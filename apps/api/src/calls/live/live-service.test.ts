import { VoiceAccountError } from "@rakazo/adapter-kit";
import { InMemoryRealtimeFanout, scriptedLive } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { deferred, flush } from "@rakazo/core/test-async";
import type * as Database from "@rakazo/db";
import { IsolationError } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deploymentVoiceFromEnv } from "../../voice/deployment-config.js";
import { endCall } from "../end-call.js";
import { createLiveTicketCodec } from "../live-relay/ticket.js";
import {
  LiveConsentRequiredError,
  LiveProviderRefusedError,
  LiveStartRateLimitedError,
  LiveTicketReusedError,
  LiveVoiceUnavailableError,
} from "./live-errors.js";
import type {
  LiveMeter,
  LiveMeterHandle,
  LiveOrchestrator,
  LiveOrchestratorOptions,
} from "./live-seams.js";
import { liveVoiceTopic } from "./live-seams.js";
import { LiveVoiceService } from "./live-service.js";

const leases = vi.hoisted(() => ({ held: new Set<string>() }));
const securityEvents = vi.hoisted(() => [] as Array<{ type: string; metadata?: unknown }>);

vi.mock("@rakazo/db", async (original) => {
  const db = await original<typeof Database>();
  return {
    ...db,
    recordSecurityEvent: async (event: { type: string; metadata?: unknown }) => {
      securityEvents.push(event);
    },
    /** An in-memory lease: one holder per key, released when the work settles. */
    withLease: async (
      _prisma: unknown,
      key: string,
      options: { signal?: AbortSignal },
      work: (lease: { signal: AbortSignal }) => Promise<unknown>,
    ) => {
      options.signal?.throwIfAborted();
      if (leases.held.has(key)) throw new db.LeaseHeldError(key);
      leases.held.add(key);
      try {
        return await work({ signal: new AbortController().signal });
      } finally {
        leases.held.delete(key);
      }
    },
  };
});
vi.mock("../../threads/thread-target.js", () => ({
  resolveThreadTarget: vi.fn(
    async (_prisma: unknown, _actor: unknown, input: { botId: string }) => {
      if (input.botId !== "bot-1") throw new IsolationError();
      return { kind: "bot", botId: "bot-1", threadId: "thread-1", bot: { name: "Pat" } };
    },
  ),
}));
vi.mock("../../bots/taught-skills.js", () => ({ assertTeachingSendAllowed: vi.fn() }));
vi.mock("../end-call.js", () => ({ endCall: vi.fn(async () => ({})) }));
vi.mock("../../account/ai-consent.js", () => ({ aiConsentStatus: vi.fn() }));
// The scripted provider receives nothing outside the server, so it has no recipient to approve.
vi.mock("../../voice/deployment-consent.js", async (original) => ({
  ...(await original<typeof import("../../voice/deployment-consent.js")>()),
  deploymentLiveRecipient: () => ({ key: "live-recipient" }),
}));

const actor = { userId: "user-1", spaceId: "space-1", email: "a@example.test" } as Actor;
const OFFER =
  "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 RTP/AVP 0\r\nm=application 9 RTP/AVP 0";
const KEY = "fake-server-key";
const speechPrice = {
  model: "speech-model",
  unit: "characters",
  microsPerUnit: 15,
  maxRequestMicros: 100000,
  source: "https://pricing.example/speech",
  version: "test-v1",
};
const deploymentVoice = deploymentVoiceFromEnv(
  JSON.stringify({
    provider: "scripted",
    allowUnmeteredUsage: true,
    connection: { plaintext: KEY },
    voiceId: "test-voice",
    pricing: { synthesize: speechPrice, transcribe: { ...speechPrice, unit: "seconds" } },
    live: {
      model: "scripted-live",
      voiceId: "alloy-test",
      price: {
        unit: "seconds",
        microsPerUnit: 4,
        source: "https://pricing.example/live",
        version: "test-v1",
      },
    },
  }),
);

function fakeMeter() {
  const handle = {
    id: "meter-1",
    extend: vi.fn(async () => true),
    opened: vi.fn(async () => {}),
    settle: vi.fn(async () => {}),
  } satisfies LiveMeterHandle;
  const meter = {
    canAdmit: vi.fn(async () => true),
    admit: vi.fn(async () => handle),
  } satisfies LiveMeter;
  return { meter, handle };
}

function fakeOrchestrator(options: LiveOrchestratorOptions) {
  const ended = deferred<{ reason: Parameters<LiveOrchestrator["close"]>[0] }>();
  const orchestrator = {
    options,
    close: vi.fn(async (reason: Parameters<LiveOrchestrator["close"]>[0]) => {
      ended.resolve({ reason });
    }),
    run: () => ended.promise,
    setMicMuted: vi.fn(),
    reportPlayed: vi.fn(),
    writeMic: vi.fn(),
  };
  return orchestrator;
}

function fakePort() {
  const closeHandlers: Array<() => void> = [];
  return {
    bufferedAmount: 0,
    emit: vi.fn(),
    audio: vi.fn(),
    flush: vi.fn(),
    onMic: vi.fn(),
    onMute: vi.fn(),
    onPlayback: vi.fn(),
    onClose: (handler: () => void) => closeHandlers.push(handler),
    close: vi.fn(),
    disconnect: () => {
      for (const handler of closeHandlers) handler();
    },
  };
}

function setup(state: { consents?: string[]; now?: () => number } = {}) {
  const realtime = new InMemoryRealtimeFanout();
  const { meter, handle } = fakeMeter();
  const orchestrators: Array<ReturnType<typeof fakeOrchestrator>> = [];
  const touched: string[] = [];
  const tables = {
    user: { findUnique: vi.fn(async () => ({ timezone: "UTC" })) },
    message: { findMany: vi.fn(async () => []) },
    session: {
      findFirst: vi.fn(async () => ({
        id: "auth-1",
        activeOrganizationId: null,
        user: { id: actor.userId, email: actor.email },
      })),
    },
    spaceMember: { findFirst: vi.fn(async () => ({ spaceId: actor.spaceId })) },
    bot: { findFirst: vi.fn(async () => ({ id: "bot-1" })) },
    aiDataConsent: {
      findMany: vi.fn(async ({ where }: { where: { recipientKey: { in: string[] } } }) =>
        where.recipientKey.in
          .filter((key) => (state.consents ?? ["live-recipient"]).includes(key))
          .map((recipientKey) => ({ recipientKey })),
      ),
    },
    spaceSettingOverride: { findUnique: vi.fn(async () => null) },
    userVoicePreference: { findFirst: vi.fn(async () => null) },
    spaceVoicePreference: { findFirst: vi.fn(async () => null) },
    userVoiceCredential: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
    },
  };
  const prisma = new Proxy(tables, {
    get(target, key: string) {
      touched.push(key);
      return Reflect.get(target, key);
    },
  });
  const deps = { prisma, secrets: {}, env: { deploymentVoice, phoneCallsEnabled: true } } as never;
  const service = new LiveVoiceService({
    deps,
    realtime,
    meter,
    tickets: createLiveTicketCodec("test-ticket-secret"),
    endUserKey: "test-end-user-key",
    ...(state.now ? { now: state.now } : {}),
    createOrchestrator: (options) => {
      const orchestrator = fakeOrchestrator(options);
      orchestrators.push(orchestrator);
      return orchestrator;
    },
  });
  return { service, realtime, meter, handle, orchestrators, touched, tables };
}

const start = (
  service: LiveVoiceService,
  input: Partial<Parameters<LiveVoiceService["start"]>[1]> = {},
  context: Partial<Parameters<LiveVoiceService["start"]>[2]> = {},
) =>
  service.start(
    actor,
    {
      botId: "bot-1",
      callId: "call-1",
      transports: ["websocket"],
      ...input,
    },
    { sessionId: "auth-1", signal: undefined, ...context },
  );

beforeEach(async () => {
  scriptedLive.reset();
  leases.held.clear();
  securityEvents.length = 0;
  vi.clearAllMocks();
  const { aiConsentStatus } = await import("../../account/ai-consent.js");
  vi.mocked(aiConsentStatus).mockResolvedValue({ recipients: [{ allowed: true }] } as never);
});
afterEach(() => vi.useRealTimers());

describe("starting a live call", () => {
  it("refuses a request with no sign-in before reading anything", async () => {
    const { service, touched } = setup();
    await expect(start(service, {}, { sessionId: undefined })).rejects.toMatchObject({
      kind: "UNAUTHORIZED",
    });
    expect(touched).toEqual([]);
  });

  it("refuses another member's bot like a missing one, before any provider is touched", async () => {
    const { service, meter } = setup();
    await expect(start(service, { botId: "not-mine" })).rejects.toBeInstanceOf(IsolationError);
    expect(scriptedLive.opened).toEqual([]);
    expect(meter.admit).not.toHaveBeenCalled();
  });

  it("does not take speech consent for live consent", async () => {
    const { service } = setup({ consents: ["voice-recipient"] });
    await expect(start(service)).rejects.toBeInstanceOf(LiveConsentRequiredError);
    expect(scriptedLive.opened).toEqual([]);
  });

  it("gives a websocket client a verifiable ticket and opens no provider session yet", async () => {
    const { service } = setup();
    const result = await start(service);
    expect(result).toMatchObject({
      available: true,
      maxSeconds: 1800,
      transport: { type: "websocket", path: "/api/voice/live/relay" },
    });
    expect(scriptedLive.opened).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(KEY);
    const redeemed = await service.redeem(
      (result as { transport: { ticket: string } }).transport.ticket,
    );
    expect(redeemed).toMatchObject({
      plan: { botId: "bot-1", callId: "call-1" },
      actor: { userId: "user-1" },
    });
  });

  it("lets a ticket be redeemed once on this instance and never when forged", async () => {
    const { service } = setup();
    const result = await start(service);
    const { ticket } = (result as { transport: { ticket: string } }).transport;
    expect(await service.redeem(ticket)).not.toBeNull();
    expect(await service.redeem(ticket)).toBeNull();
    expect(await service.redeem(`${ticket}x`)).toBeNull();
  });

  it("answers available: false when the client offers nothing the model can run", async () => {
    const { service } = setup();
    expect(await start(service, { transports: [] })).toEqual({
      available: false,
      reason: "no_transport",
    });
  });

  it("answers available: false when the operator's allowance cannot cover a call", async () => {
    const { service, meter } = setup();
    meter.canAdmit.mockResolvedValue(false);
    expect(await start(service)).toEqual({ available: false, reason: "off" });
  });

  it("limits how many calls a member may start in a minute", async () => {
    const { service } = setup();
    for (let attempt = 0; attempt < 6; attempt += 1) await start(service);
    await expect(start(service)).rejects.toBeInstanceOf(LiveStartRateLimitedError);
  });

  it("opens a webrtc call with the server's own config and answers the offer", async () => {
    const { service, orchestrators, meter, handle } = setup();
    const result = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    expect(result).toMatchObject({ available: true, transport: { type: "webrtc" } });
    expect(scriptedLive.opened).toEqual([
      expect.objectContaining({
        model: "scripted-live",
        voiceId: "alloy-test",
        transport: "webrtc",
      }),
    ]);
    expect(scriptedLive.opened[0]!.endUserRef).not.toContain("user-1");
    expect(meter.admit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1" }),
      expect.objectContaining({ callId: "call-1", provider: "scripted", maxSeconds: 1800 }),
    );
    expect(handle.opened).toHaveBeenCalled();
    expect(orchestrators).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(KEY);
    await service.drain("test", new AbortController().signal);
  });

  it("shows the client only events with no key, SDP, ticket or transcript beyond the caption", async () => {
    const { service, realtime, orchestrators } = setup();
    const heard: string[] = [];
    await realtime.subscribe(liveVoiceTopic("user-1"), (payload) => heard.push(payload));
    await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    orchestrators[0]!.options.sink.emit({ type: "ready" });
    orchestrators[0]!.options.sink.emit({
      type: "caption",
      role: "assistant",
      itemId: "item-1",
      text: "Hello there",
      final: true,
    });
    await flush();
    const everything = heard.join("");
    expect(everything).toContain("Hello there");
    for (const secret of [KEY, OFFER, "scripted-live:"]) expect(everything).not.toContain(secret);
    await service.drain("test", new AbortController().signal);
  });

  it("tells a client that starts following after the call was ready that it is ready", async () => {
    const { service, orchestrators } = setup();
    const result = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    const { sessionId } = result as { sessionId: string };
    orchestrators[0]!.options.sink.emit({ type: "ready" });
    await flush();
    const followed = service.events(actor, sessionId, undefined);
    expect((await followed.next()).value).toEqual({ type: "ready" });
    await followed.return(undefined);
    await service.drain("test", new AbortController().signal);
  });

  it("tells a client that starts following while the assistant is speaking that it is", async () => {
    const { service, orchestrators } = setup();
    const result = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    const { sessionId } = result as { sessionId: string };
    const { sink } = orchestrators[0]!.options;
    sink.emit({ type: "ready" });
    sink.emit({ type: "speaking", who: "assistant", speaking: true });
    sink.emit({ type: "speaking", who: "user", speaking: true });
    sink.emit({ type: "interrupted", itemId: "item-1" });
    await flush();
    const followed = service.events(actor, sessionId, undefined);
    expect((await followed.next()).value).toEqual({ type: "ready" });
    expect((await followed.next()).value).toEqual({
      type: "speaking",
      who: "user",
      speaking: true,
    });
    await followed.return(undefined);
    await service.drain("test", new AbortController().signal);
  });

  it("maps a refusal from the member's own provider account to a client error", async () => {
    const { service, handle } = setup();
    scriptedLive.script = {
      failOpen: new VoiceAccountError("VOICE_KEY_REJECTED", "Key rejected."),
    };
    const failure = await start(service, { transports: ["webrtc"], offerSdp: OFFER }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LiveProviderRefusedError);
    expect(failure).toBeInstanceOf(ClientError);
    expect(handle.settle).toHaveBeenCalledWith(undefined, 0);
  });

  it("frees the lease, settles the meter at zero and falls back when the provider cannot open", async () => {
    const { service, handle } = setup();
    scriptedLive.script = { failOpen: new Error("connection reset") };
    expect(await start(service, { transports: ["webrtc"], offerSdp: OFFER })).toEqual({
      available: false,
      reason: "provider_unavailable",
    });
    expect(handle.settle).toHaveBeenCalledWith(undefined, 0);
    expect(leases.held.size).toBe(0);
  });

  it("settles a call that never opened at zero however long the provider took to fail", async () => {
    let clock = 0;
    const { service, handle } = setup({ now: () => (clock += 5_000) });
    scriptedLive.script = { failOpen: new Error("connection reset") };
    await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    expect(handle.settle).toHaveBeenCalledWith(undefined, 0);
  });
});

describe("running a call over the relay", () => {
  async function attached(service: LiveVoiceService, callId = "call-1") {
    const result = await start(service, { callId });
    const redeemed = await service.redeem(
      (result as { transport: { ticket: string } }).transport.ticket,
    );
    const port = fakePort();
    const done = service.attach(redeemed!, port as never);
    await vi.waitFor(() => expect(scriptedLive.opened.length).toBeGreaterThan(0));
    return { port, done, redeemed: redeemed! };
  }

  it("runs the call until the orchestrator ends it and records its start and end", async () => {
    const { service, orchestrators, handle } = setup();
    const { done, port } = await attached(service);
    expect(port.onMic).toHaveBeenCalled();
    await vi.waitFor(() => expect(orchestrators).toHaveLength(1));
    await orchestrators[0]!.close("idle");
    await done;
    expect(securityEvents.map((event) => event.type)).toEqual([
      "voice.live.started",
      "voice.live.ended",
    ]);
    expect(JSON.stringify(securityEvents)).not.toContain(KEY);
    expect(handle.opened).toHaveBeenCalled();
    expect(leases.held.size).toBe(0);
  });

  it("ends the call when the socket closes", async () => {
    const { service, orchestrators } = setup();
    const { done, port } = await attached(service);
    await vi.waitFor(() => expect(orchestrators).toHaveLength(1));
    port.disconnect();
    await done;
    expect(orchestrators[0]!.close).toHaveBeenCalledWith("hangup");
  });

  it("refuses a ticket that was already used on another instance", async () => {
    const { service } = setup();
    const result = await start(service);
    const redeemed = await service.redeem(
      (result as { transport: { ticket: string } }).transport.ticket,
    );
    leases.held.add(`live-session:${redeemed!.plan.sessionId}`);
    await expect(service.attach(redeemed!, fakePort() as never)).rejects.toBeInstanceOf(
      LiveTicketReusedError,
    );
    expect(scriptedLive.opened).toEqual([]);
  });

  it("closes a member's first call when they start a second", async () => {
    const { service, orchestrators } = setup();
    const first = await attached(service, "call-1");
    await vi.waitFor(() => expect(orchestrators).toHaveLength(1));
    const second = await attached(service, "call-2");
    await first.done;
    expect(orchestrators[0]!.close).toHaveBeenCalledWith("superseded");
    await vi.waitFor(() => expect(orchestrators).toHaveLength(2));
    await orchestrators[1]!.close("hangup");
    await second.done;
  });

  it("closes a call as resumable when another process asks it to abandon", async () => {
    const { service, realtime, orchestrators } = setup();
    const { done } = await attached(service, "call-1");
    await vi.waitFor(() => expect(orchestrators).toHaveLength(1));
    await realtime.publish(
      liveVoiceTopic("user-1"),
      JSON.stringify({ v: 1, type: "end", reason: "abandoned", sessionId: "*" }),
    );
    await vi.waitFor(() => expect(orchestrators[0]!.close).toHaveBeenCalledWith("provider_closed"));
    await orchestrators[0]!.close("hangup");
    await done;
  });
});

describe("hanging up", () => {
  it("files the hang-up for this process's own call, then closes it", async () => {
    const { service, orchestrators } = setup();
    const result = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    const { sessionId } = result as { sessionId: string };
    await service.end(actor, { botId: "bot-1", callId: "call-1", sessionId, durationSeconds: 42 });
    expect(endCall).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      { botId: "bot-1", threadId: "thread-1" },
      { callId: "call-1", durationSeconds: 42 },
    );
    expect(orchestrators[0]!.close).toHaveBeenCalledWith("hangup");
  });

  it("asks another process to end its call and still files the hang-up", async () => {
    const { service, realtime } = setup();
    const heard: string[] = [];
    await realtime.subscribe(liveVoiceTopic("user-1"), (payload) => heard.push(payload));
    await service.end(actor, { botId: "bot-1", callId: "call-9", sessionId: "elsewhere" });
    expect(heard.map((payload) => JSON.parse(payload))).toEqual([
      { v: 1, type: "end", reason: "user", sessionId: "elsewhere" },
    ]);
    expect(endCall).toHaveBeenCalledOnce();
  });

  it("closes an abandoned session as one the client may resume, without filing the hang-up", async () => {
    const { service, orchestrators } = setup();
    const result = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    const { sessionId } = result as { sessionId: string };
    await service.end(actor, { botId: "bot-1", callId: "call-1", sessionId, abandon: true });
    expect(orchestrators[0]!.close).toHaveBeenCalledWith("provider_closed");
    expect(endCall).not.toHaveBeenCalled();
  });

  it("asks another process to close an abandoned call without filing the hang-up", async () => {
    const { service, realtime } = setup();
    const heard: string[] = [];
    await realtime.subscribe(liveVoiceTopic("user-1"), (payload) => heard.push(payload));
    await service.end(actor, {
      botId: "bot-1",
      callId: "call-9",
      sessionId: "elsewhere",
      abandon: true,
    });
    expect(heard.map((payload) => JSON.parse(payload))).toEqual([
      { v: 1, type: "end", reason: "abandoned", sessionId: "elsewhere" },
    ]);
    expect(endCall).not.toHaveBeenCalled();
  });

  it("continues a call that resumes: the session it replaces closes without filing the hang-up", async () => {
    const { service, orchestrators } = setup();
    const first = await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    await start(service, {
      transports: ["webrtc"],
      offerSdp: OFFER,
      resumeOf: (first as { sessionId: string }).sessionId,
    });
    expect(orchestrators[0]!.close).toHaveBeenNthCalledWith(1, "provider_closed");
    expect(orchestrators[1]!.close).not.toHaveBeenCalled();
    expect(endCall).not.toHaveBeenCalled();
  });

  it("is refused for a bot that is not the caller's", async () => {
    const { service } = setup();
    await expect(
      service.end(actor, { botId: "not-mine", callId: "call-1", sessionId: "s" }),
    ).rejects.toBeInstanceOf(IsolationError);
    expect(endCall).not.toHaveBeenCalled();
  });
});

describe("draining", () => {
  it("ends the calls this process runs and refuses new ones afterwards", async () => {
    const { service, orchestrators } = setup();
    await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    await service.drain("server_stopping", new AbortController().signal);
    expect(orchestrators[0]!.close).toHaveBeenCalledWith("server_shutdown");
    expect(service.signal.aborted).toBe(true);
    await expect(start(service)).rejects.toBeInstanceOf(LiveVoiceUnavailableError);
  });

  it("gives up waiting at the deadline", async () => {
    const { service, orchestrators } = setup();
    await start(service, { transports: ["webrtc"], offerSdp: OFFER });
    orchestrators[0]!.close.mockReturnValue(new Promise(() => {}));
    const deadline = new AbortController();
    const drained = service.drain("server_stopping", deadline.signal);
    deadline.abort();
    await drained;
    expect(service.signal.aborted).toBe(true);
  });
});
