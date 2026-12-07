import type { Actor } from "@rakazo/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aiConsentStatus } from "../../account/ai-consent.js";
import type { RouterDeps } from "../../router.js";
import { deploymentVoiceFromEnv } from "../../voice/deployment-config.js";
import { planActor, requireLiveConsent, sessionStillValid, stillAuthorized } from "./live-authz.js";
import { LiveConsentRequiredError } from "./live-errors.js";
import type { LivePlan } from "./live-seams.js";
import { chooseLive } from "./live-target.js";

vi.mock("./live-target.js", () => ({ chooseLive: vi.fn() }));
vi.mock("../../account/ai-consent.js", () => ({ aiConsentStatus: vi.fn() }));
// The scripted provider receives nothing outside the server, so it has no recipient to approve.
vi.mock("../../voice/deployment-consent.js", async (original) => ({
  ...(await original<typeof import("../../voice/deployment-consent.js")>()),
  deploymentLiveRecipient: () => ({ key: "live-recipient" }),
}));

const actor = { userId: "test-user", spaceId: "test-space" } as Actor;
const plan: LivePlan = {
  sessionId: "s1",
  callId: "c1",
  botId: "bot-1",
  threadId: "thread-1",
  userId: actor.userId,
  spaceId: actor.spaceId,
  authSessionId: "auth-1",
  funding: "user",
  transport: "websocket",
  resumed: false,
};

function fakeDeps(state: {
  session?: boolean;
  member?: boolean;
  bot?: boolean;
  consents?: string[];
  deployment?: boolean;
}) {
  const live = {
    model: "scripted-live",
    voiceId: "alloy-test",
    price: {
      unit: "seconds",
      microsPerUnit: 4,
      source: "https://pricing.example/live",
      version: "test-v1",
    },
  };
  const speechPrice = {
    model: "speech-model",
    unit: "characters",
    microsPerUnit: 15,
    maxRequestMicros: 100000,
    source: "https://pricing.example/speech",
    version: "test-v1",
  };
  return {
    env: {
      deploymentVoice: state.deployment
        ? deploymentVoiceFromEnv(
            JSON.stringify({
              provider: "scripted",
              allowUnmeteredUsage: true,
              connection: { plaintext: "fake-server-key" },
              voiceId: "test-voice",
              pricing: { synthesize: speechPrice, transcribe: { ...speechPrice, unit: "seconds" } },
              live,
            }),
          )
        : undefined,
    },
    prisma: {
      session: {
        findFirst: vi.fn().mockResolvedValue(
          state.session === false
            ? null
            : {
                id: "auth-1",
                activeOrganizationId: null,
                user: { id: "test-user", email: "a@example.test" },
              },
        ),
      },
      spaceMember: {
        findFirst: vi
          .fn()
          .mockResolvedValue(state.member === false ? null : { spaceId: "test-space" }),
      },
      bot: { findFirst: vi.fn().mockResolvedValue(state.bot === false ? null : { id: "bot-1" }) },
      aiDataConsent: {
        findMany: vi.fn(async ({ where }: { where: { recipientKey: { in: string[] } } }) =>
          where.recipientKey.in
            .filter((key) => state.consents?.includes(key))
            .map((recipientKey) => ({ recipientKey })),
        ),
      },
    },
    secrets: {},
  } as unknown as RouterDeps;
}

beforeEach(() => {
  vi.mocked(chooseLive).mockResolvedValue({ funding: "user", optedIn: true } as never);
  vi.mocked(aiConsentStatus).mockResolvedValue({
    recipients: [{ allowed: true }],
  } as never);
});

describe("live authorization", () => {
  it("lets a call go on while sign-in, membership, bot and consent all stand", async () => {
    expect(await sessionStillValid(fakeDeps({}), actor, plan)).toBe(true);
  });

  it.each([
    ["the sign-in ended", { session: false }],
    ["the member left the Space", { member: false }],
    ["the bot was archived", { bot: false }],
  ])("ends the call when %s", async (_name, state) => {
    expect(await sessionStillValid(fakeDeps(state), actor, plan)).toBe(false);
  });

  it("ends a call on the member's own connection once that connection or its live switch is gone", async () => {
    vi.mocked(chooseLive).mockResolvedValue({ funding: "deployment", optedIn: true } as never);
    expect(await sessionStillValid(fakeDeps({}), actor, plan)).toBe(false);
    const deployed = fakeDeps({ deployment: true, consents: ["live-recipient"] });
    expect(await sessionStillValid(deployed, actor, { ...plan, funding: "deployment" })).toBe(true);
  });

  it("ends the call when the member withdrew consent", async () => {
    vi.mocked(aiConsentStatus).mockResolvedValue({ recipients: [{ allowed: false }] } as never);
    expect(await sessionStillValid(fakeDeps({}), actor, plan)).toBe(false);
  });

  it("asks for the live recipient only, never a speech approval", async () => {
    await sessionStillValid(fakeDeps({}), actor, plan);
    expect(aiConsentStatus).toHaveBeenCalledWith(expect.anything(), actor, { uses: ["live"] });
  });

  it("judges an operator-funded call by its own live recipient, which speech consent never covers", async () => {
    await expect(
      requireLiveConsent(
        fakeDeps({ deployment: true, consents: ["voice-recipient"] }),
        actor,
        "deployment",
      ),
    ).rejects.toBeInstanceOf(LiveConsentRequiredError);
    await expect(
      requireLiveConsent(
        fakeDeps({ deployment: true, consents: ["live-recipient"] }),
        actor,
        "deployment",
      ),
    ).resolves.toBeUndefined();
    expect(aiConsentStatus).not.toHaveBeenCalled();
  });

  it("keeps the call when the check itself fails", async () => {
    const deps = fakeDeps({});
    vi.spyOn(deps.prisma.session, "findFirst").mockRejectedValue(new Error("database down"));
    expect(await stillAuthorized(deps, actor, plan)()).toBe(true);
  });

  it("refuses a ticket whose sign-in or membership no longer stands, with no detail", async () => {
    expect(await planActor(fakeDeps({}).prisma, plan)).toMatchObject({
      userId: "test-user",
      spaceId: "test-space",
    });
    expect(await planActor(fakeDeps({ session: false }).prisma, plan)).toBeNull();
    expect(await planActor(fakeDeps({ member: false }).prisma, plan)).toBeNull();
  });
});
