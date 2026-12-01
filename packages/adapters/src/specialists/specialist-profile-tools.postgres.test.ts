import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { specialistTools } from "../runs/tools/run-tools-specialists.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("the Chief's saved specialists (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let identity: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
  const publishSpaceChange = vi.fn(async () => undefined);

  beforeAll(async () => {
    const db = createDb(url!);
    prisma = asSystem(db.prisma);
    identity = await runAsSystem("specialist tools fixture", () =>
      provisionMessagingIdentity(db.prisma, {
        provider: "email",
        address: `specialists-${randomUUID()}@example.test`,
      }),
    );
    close = async () => {
      await prisma.specialistProfile.deleteMany({ where: { spaceId: identity.spaceId } });
      await prisma.organization.deleteMany({ where: { id: identity.spaceId } });
      await prisma.user.deleteMany({ where: { id: identity.userId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    };
  });
  afterAll(async () => close?.());

  async function call(
    name: keyof typeof specialistTools,
    args: Record<string, unknown>,
    trigger = "user",
  ) {
    const ctx = {
      deps: { prisma, events: { publishSpaceChange } },
      run: { spaceId: identity.spaceId, userId: identity.userId, trigger },
      secrets: [],
    } as unknown as RunContext;
    const toolCall = {
      name,
      args,
      finish: async (result: unknown) => result,
    } as unknown as ToolCall;
    return (await specialistTools[name]!(ctx, toolCall)) as Record<string, unknown>;
  }

  const researcher = {
    name: "Market researcher",
    description: "Researches competitors and market sizes for a company",
    instructions: "Cite every number.",
  };

  it("saves a specialist and refuses a second one with the same name, even when told to go ahead", async () => {
    await expect(call("create_specialist", researcher)).resolves.toMatchObject({
      created: true,
      specialist: { name: "Market researcher", version: 1, tools: null },
    });
    expect(publishSpaceChange).toHaveBeenCalledWith(identity.spaceId, "specialists");
    await expect(
      call("create_specialist", { ...researcher, name: "market  RESEARCHER", create_anyway: true }),
    ).resolves.toMatchObject({ code: "specialist_profile_name_taken" });
  });

  it("returns similar specialists instead of creating one, unless it is told to create anyway", async () => {
    const similar = {
      name: "Market analyst researcher",
      description: researcher.description,
      instructions: "Compare the top five.",
    };
    await expect(call("create_specialist", similar)).resolves.toMatchObject({
      created: false,
      similar: [{ name: "Market researcher", version: 1 }],
    });
    await expect(call("find_specialist", { query: "competitors market" })).resolves.toMatchObject({
      specialists: [{ name: "Market researcher" }],
    });
    await expect(
      call("create_specialist", { ...similar, create_anyway: true }),
    ).resolves.toMatchObject({ created: true });
  });

  it("refuses a skill the member does not have", async () => {
    await expect(
      call("create_specialist", {
        name: "Letter writer",
        description: "Drafts formal letters",
        instructions: "Be formal.",
        skills: ["No such skill"],
      }),
    ).resolves.toMatchObject({ code: "specialist_skill_not_found" });
  });

  it("bumps the version on a change, and a retired name can be saved again", async () => {
    await expect(
      call("update_specialist", { name: "Market researcher", instructions: "Cite sources." }),
    ).resolves.toMatchObject({ updated: true, specialist: { version: 2 } });
    await expect(
      call("update_specialist", { name: "Market researcher", instructions: "Cite sources." }),
    ).resolves.toMatchObject({ updated: false, specialist: { version: 2 } });
    await expect(call("retire_specialist", { name: "Market researcher" })).resolves.toEqual({
      retired: true,
      name: "Market researcher",
    });
    await expect(call("find_specialist", {})).resolves.toMatchObject({
      specialists: [{ name: "Market analyst researcher" }],
    });
    await expect(
      call("create_specialist", { ...researcher, create_anyway: true }),
    ).resolves.toMatchObject({ created: true });
  });

  it("is not reachable from a specialist's own run", async () => {
    await expect(call("find_specialist", {}, "helper")).resolves.toMatchObject({
      error: expect.stringContaining("cannot delegate"),
    });
  });
});
