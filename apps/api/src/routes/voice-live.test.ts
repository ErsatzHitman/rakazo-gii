import type { Actor, LiveClientEvent } from "@rakazo/contracts";
import type * as Database from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { LiveVoiceUnavailableError } from "../calls/live/live-errors.js";
import type { RouterContext } from "./context.js";
import { voiceLiveRoutes } from "./voice-live.js";

const lockSpaceSettings = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Database>()),
  lockSpaceSettings,
}));

type Handler = (options: unknown) => Promise<unknown> | AsyncGenerator<unknown>;
const handler = { handler: (work: Handler) => work };
const actor = { userId: "user-1", spaceId: "space-1" } as Actor;
const signal = new AbortController().signal;

function routesFor(
  deps: Record<string, unknown>,
): Record<"start" | "end" | "events" | "setOptIn", Handler> {
  return voiceLiveRoutes({
    deps,
    authed: { voice: { live: { setOptIn: handler } } },
    callsEnabled: { voice: { live: { start: handler, end: handler, events: handler } } },
  } as unknown as RouterContext) as never;
}

describe("voice.live routes", () => {
  it("keeps the turn-based call when the deployment has no live service", async () => {
    const routes = routesFor({});
    expect(
      await routes.start({ context: { actor, sessionId: "auth-1", signal }, input: {} }),
    ).toEqual({ available: false, reason: "off" });
    await expect(
      routes.end({ context: { actor }, input: {} }) as Promise<unknown>,
    ).rejects.toBeInstanceOf(LiveVoiceUnavailableError);
  });

  it("starts a call as the signed-in member and passes the request's own signal", async () => {
    const liveVoice = { start: vi.fn(async () => ({ available: false, reason: "off" })) };
    const input = { botId: "bot-1", callId: "call-1", transports: ["websocket"] };
    await routesFor({ liveVoice }).start({
      context: { actor, sessionId: "auth-1", signal },
      input,
    });
    expect(liveVoice.start).toHaveBeenCalledWith(actor, input, { sessionId: "auth-1", signal });
  });

  it("streams the events of the named call", async () => {
    const event: LiveClientEvent = { type: "ready" };
    const liveVoice = {
      events: vi.fn(async function* () {
        yield event;
      }),
    };
    const stream = routesFor({ liveVoice }).events({
      context: { actor, signal },
      input: { sessionId: "s1" },
    }) as AsyncGenerator<unknown>;
    const received: unknown[] = [];
    for await (const next of stream) received.push(next);
    expect(received).toEqual([event]);
    expect(liveVoice.events).toHaveBeenCalledWith(actor, "s1", signal);
  });

  describe("setOptIn", () => {
    function optInDeps(provider: string) {
      const update = vi.fn(async () => ({}));
      const tx = {
        spaceSettingOverride: { findUnique: vi.fn(async () => null) },
        userVoicePreference: {
          findFirst: vi.fn(async () => ({
            credential: {
              id: "cred-1",
              userId: actor.userId,
              provider,
              secretId: "secret-1",
              createdAt: new Date(0),
              updatedAt: new Date(0),
            },
            isDefault: true,
            voiceId: "alloy-test",
            speechModel: null,
          })),
        },
        spaceVoicePreference: { findFirst: vi.fn(async () => null) },
        userVoiceCredential: { update },
      };
      return {
        update,
        deps: {
          prisma: { $transaction: async (work: (client: typeof tx) => unknown) => work(tx) },
          env: { phoneCallsEnabled: true },
        },
      };
    }

    it("writes the choice on the default connection under the settings lock and returns the status", async () => {
      const { deps, update } = optInDeps("scripted");
      const status = await routesFor(deps).setOptIn({
        context: { actor },
        input: { enabled: true },
      });
      expect(lockSpaceSettings).toHaveBeenCalled();
      expect(update).toHaveBeenCalledWith({
        where: { id: "cred-1" },
        data: { liveEnabled: true },
      });
      expect(status).toMatchObject({ configured: true, provider: "scripted" });
    });

    it("refuses a connection that cannot hold a live call", async () => {
      const { deps, update } = optInDeps("no-live-here");
      await expect(
        routesFor(deps).setOptIn({
          context: { actor },
          input: { enabled: true },
        }) as Promise<unknown>,
      ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
      expect(update).not.toHaveBeenCalled();
    });
  });
});
