import type * as Db from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { resolveConnectedModelKey, resolveModelKey } from "../runs/turn/run-model.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Db>()),
  organizationForMember: async () => ({ organizationId: "organization-example" }),
  creditAccount: async () => ({ mode: "credits", balanceMicros: 1000000n }),
}));
const scope = { userId: "member-example", spaceId: "space-example" };
const offering = {
  id: "offering-example",
  connectionId: "operator-connection",
  provider: "anthropic",
  modelId: "approved-model",
  price: { input: 1, output: 2, cacheRead: 0, cacheWrite: 1 },
};
function setup() {
  vi.stubEnv(
    "MODEL_CREDIT_OFFERINGS",
    JSON.stringify({ defaultOfferingId: offering.id, offerings: [offering] }),
  );
  const personal = {
    id: "personal-connection",
    secretId: "personal-secret",
    provider: offering.provider,
  };
  const findUnique = vi.fn(async () => ({
    id: offering.connectionId,
    provider: offering.provider,
    userId: "operator-example",
    secretId: "operator-secret",
  }));
  const findFirst = vi.fn(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    ciphertext: where.id,
  }));
  const load = vi.fn(async (sealed: string) =>
    JSON.stringify({
      kind: "api_key",
      key: sealed === "operator-secret" ? "fake-operator-key" : "fake-personal-key",
    }),
  );
  const organizationConnection =
    vi.fn<() => Promise<{ secretId: string; ciphertext: string } | null>>();
  const deps = {
    billingEnabled: true,
    prisma: {
      userModelCredential: { findUnique, findFirst: vi.fn(async () => personal) },
      userModelPreference: { findFirst: vi.fn(async () => null) },
      space: {
        findFirst: vi.fn(async () => ({
          organization: { modelCredits: { mode: "credits", balanceMicros: 1000000n } },
        })),
      },
      secret: { findFirst },
      organizationModelConnection: { findFirst: organizationConnection },
    },
    secretStore: { load },
  } as unknown as ExecutorDeps;
  return { deps, personal, load, findUnique, findFirst, organizationConnection };
}
afterEach(() => vi.unstubAllEnvs());
it("refuses an old credit connection without reading a key", async () => {
  const { deps, load, findUnique } = setup();
  await expect(
    resolveConnectedModelKey(
      deps,
      scope,
      offering.provider,
      offering.modelId,
      undefined,
      false,
      `credits:${offering.id}`,
    ),
  ).rejects.toThrow("Selected model connection is unavailable");
  expect(load).not.toHaveBeenCalled();
  expect(findUnique).not.toHaveBeenCalled();
});

describe("organization model funding", () => {
  it("runs a selected organization connection without a credit observer", async () => {
    const { deps, load, findUnique, organizationConnection } = setup();
    const connectionId = "organization:team-connection";
    organizationConnection.mockResolvedValue({ secretId: "org-secret", ciphertext: "sealed-org" });
    load.mockResolvedValueOnce(JSON.stringify({ kind: "api_key", key: "fake-team-key" }));
    const result = await resolveModelKey(
      deps,
      scope.userId,
      scope.spaceId,
      null,
      offering.provider,
      offering.modelId,
      undefined,
      { connectionId },
    );
    expect(result).toMatchObject({
      apiKey: "fake-team-key",
      billing: "organization",
      connectionId,
    });
    expect(result.callObserver).toBeUndefined();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("refuses a stale organization selection before loading a key or routing to credits", async () => {
    const { deps, load, findUnique, organizationConnection } = setup();
    organizationConnection.mockResolvedValue(null);
    await expect(
      resolveModelKey(
        deps,
        scope.userId,
        scope.spaceId,
        null,
        offering.provider,
        offering.modelId,
        undefined,
        { connectionId: "organization:removed" },
      ),
    ).rejects.toThrow("Choose an available organization model");
    expect(load).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });
});
