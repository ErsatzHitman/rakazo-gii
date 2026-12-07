import type {
  AdapterContext,
  LiveEvent,
  LiveOpenRequest,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import { LiveVoiceError, VoiceAccountError } from "@rakazo/adapter-kit";
import { flush } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenAiGptLiveProvider } from "../../providers/voice/openai/openai-gpt-live.js";
import {
  createFakeClock,
  createGptLiveEmulator,
} from "../../providers/voice/openai/openai-gpt-live-emulator.test-support.js";
import { OpenAiLiveVoiceProvider } from "../../providers/voice/openai/openai-live-voice.js";
import { OpenAiRealtimeProvider } from "../../providers/voice/openai/openai-realtime.js";
import { createRealtimeEmulator } from "../../providers/voice/openai/openai-realtime-emulator.test-support.js";
import {
  ScriptedLiveProvider,
  scriptedLive,
} from "../../providers/voice/scripted/scripted-live.js";
import { createLiveVoiceProvider, liveModelEntry } from "../voice-factory.js";
import { voiceRequestError } from "../voice-http.js";
import { knownVoiceProvider, voiceProviders } from "../voice-providers.js";
import type { LivePeer } from "./live-peer.test-support.js";
import { delegateResultNote } from "./live-voice.prompt.js";
import { LIVE_VOICE_TOOLS } from "./live-voice.tool-definition.js";

const KEY = "sk-test-conformance-key";
const END_USER_REF = "user-ref-conformance";
const CONTEXT: AdapterContext = {
  operationId: "o",
  traceId: "t",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const OFFER_SDP = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";

/** A provider under test, wired to a fake peer and a clock the test moves. */
interface Harness {
  provider: LiveVoiceProvider;
  peer(): LivePeer;
  /** Moves the clock the adapter reads, and lets what waits on it run. */
  advance(ms: number): Promise<void>;
  refuseOpen(kind: "auth" | "quota"): void;
  /** The end-user reference every provider request carried. */
  endUserRefs(): string[];
  /** Whether the key travelled in a request header; undefined when the provider has no requests. */
  keyInHeaders(): boolean | undefined;
  /** Delivers a call to a tool that was never offered. */
  unknownTool?(): void;
}

interface LiveConformanceFixture {
  /** The id under which the provider is registered. */
  providerId: string;
  model: string;
  voiceId: string;
  transport: "webrtc" | "websocket";
  /** task.requested names the user's turn. */
  namesUserItem: boolean;
  /** The adapter fails the session instead of throwing when its event buffer overflows. */
  guardsOverflow: boolean;
  /** The peer's duplicate delivery of a call reaches the session, which must drop it. */
  repeatsDelivery: boolean;
  /** A rate limit reaches the stream as a notice. */
  rateLimitNotice: boolean;
  start(): Harness;
}

function holdersOf(clock: ReturnType<typeof createFakeClock>) {
  return { now: clock.now, delay: clock.delay };
}

function openAi(
  gptLive: ConstructorParameters<typeof OpenAiGptLiveProvider>[0],
  realtime: ConstructorParameters<typeof OpenAiRealtimeProvider>[0],
) {
  return new OpenAiLiveVoiceProvider({
    gptLive: new OpenAiGptLiveProvider(gptLive),
    realtime: new OpenAiRealtimeProvider(realtime),
  });
}

function gptLiveFixture(transport: "webrtc" | "websocket"): LiveConformanceFixture {
  return {
    providerId: "openai",
    model: "gpt-live-1.1",
    voiceId: "marin",
    transport,
    namesUserItem: true,
    guardsOverflow: true,
    repeatsDelivery: true,
    rateLimitNotice: true,
    start() {
      const clock = createFakeClock();
      const emulator = createGptLiveEmulator({ apiKey: KEY, now: clock.now });
      const options = { fetch: emulator.fetch, connect: emulator.connect, ...holdersOf(clock) };
      return {
        provider: openAi(options, {}),
        peer: () => emulator.peer,
        advance: clock.advance,
        refuseOpen: (kind) => emulator.refuseNext(kind),
        endUserRefs: () =>
          emulator.requestHeaders.map((headers) => headers["openai-safety-identifier"] ?? ""),
        keyInHeaders: () =>
          emulator.requestHeaders.every((headers) => headers.authorization === `Bearer ${KEY}`),
      };
    },
  };
}

const fixtures = {
  scripted: {
    providerId: "scripted",
    model: "scripted-live",
    voiceId: "alloy-test",
    transport: "websocket",
    namesUserItem: false,
    guardsOverflow: false,
    repeatsDelivery: false,
    rateLimitNotice: false,
    start() {
      const clock = createFakeClock();
      return {
        provider: new ScriptedLiveProvider(holdersOf(clock)),
        peer: () => {
          const session = scriptedLive.latest();
          if (!session) throw new Error("No scripted session is open.");
          return session;
        },
        advance: clock.advance,
        refuseOpen: (kind) => {
          scriptedLive.script = {
            failOpen: voiceRequestError(kind === "auth" ? 401 : 402, "scripted", "starting", {}),
          };
        },
        endUserRefs: () => scriptedLive.opened.map((opened) => opened.endUserRef),
        keyInHeaders: () => undefined,
      };
    },
  },
  "gpt-live over webrtc": gptLiveFixture("webrtc"),
  "gpt-live over websocket": gptLiveFixture("websocket"),
  realtime: {
    providerId: "openai",
    model: "gpt-realtime-2.1-mini",
    voiceId: "marin",
    transport: "websocket",
    namesUserItem: true,
    guardsOverflow: true,
    repeatsDelivery: true,
    rateLimitNotice: true,
    start() {
      const clock = createFakeClock();
      const emulator = createRealtimeEmulator({ apiKey: KEY });
      const options = { connect: emulator.connect, ...holdersOf(clock) };
      return {
        provider: openAi({}, options),
        peer: () => emulator.peer,
        advance: clock.advance,
        refuseOpen: (kind) => emulator.refuseNext(kind),
        endUserRefs: () =>
          emulator.requestHeaders.map((headers) => headers["openai-safety-identifier"] ?? ""),
        keyInHeaders: () =>
          emulator.requestHeaders.every((headers) => headers.authorization === `Bearer ${KEY}`),
        unknownTool: () => emulator.unknownTool("call_unknown"),
      };
    },
  },
} satisfies Record<string, LiveConformanceFixture>;

const INSTRUCTIONS = "Static persona for the conformance suite.";
const SESSION_FACTS = "Bot: Ada\nLocal time: 09:00";

function openRequest(fixture: LiveConformanceFixture): LiveOpenRequest {
  return {
    apiKey: KEY,
    endUserRef: END_USER_REF,
    config: {
      model: fixture.model,
      voiceId: fixture.voiceId,
      instructions: INSTRUCTIONS,
      sessionFacts: SESSION_FACTS,
      tools: LIVE_VOICE_TOOLS,
      turnTaking: "balanced",
      interruptible: true,
      idleTimeoutSeconds: 120,
      maxSessionSeconds: 3600,
    },
    client:
      fixture.transport === "webrtc"
        ? { transport: "webrtc", offerSdp: OFFER_SDP }
        : { transport: "websocket" },
    signal: new AbortController().signal,
  };
}

/** `ms` of 24 kHz PCM16 silence. */
function audio(ms: number): Uint8Array {
  return new Uint8Array(ms * 48);
}

async function begin(fixture: LiveConformanceFixture, options: { consume?: boolean } = {}) {
  const harness = fixture.start();
  const session = await harness.provider.open(openRequest(fixture), CONTEXT);
  const events: LiveEvent[] = [];
  let done: Promise<void> = Promise.resolve();
  const consume = () => {
    done = (async () => {
      for await (const event of session.events()) events.push(event);
    })();
  };
  if (options.consume !== false) consume();
  await flush();
  return { harness, session, events, consume, finished: () => done };
}

/** Lets the provider's replies and anything waiting on the clock run. */
async function settle(harness: Harness) {
  await harness.advance(1000);
}

const describeCapabilities = (fixture: LiveConformanceFixture) =>
  createLiveVoiceProvider(fixture.providerId).describe(fixture.model).capabilities;

beforeEach(() => {
  vi.stubEnv("AGENT_RUNTIME", "scripted");
  scriptedLive.reset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  scriptedLive.reset();
});

describe("live provider coverage", () => {
  it("has a fixture for every provider that can hold a live call", () => {
    const covered = new Set(Object.values(fixtures).map((fixture) => fixture.providerId));
    const live = Object.entries(voiceProviders).filter(([, definition]) => definition.live);
    expect(live.map(([id]) => id).filter((id) => !covered.has(id))).toEqual([]);
  });
});

describe.each(Object.entries(fixtures))("live conformance: %s", (_name, fixture) => {
  it("describes the model the catalog lists", () => {
    const entry = liveModelEntry(fixture.providerId, fixture.model);
    const { capabilities } = createLiveVoiceProvider(fixture.providerId).describe(fixture.model);
    expect(entry?.transports).toEqual(capabilities.transports);
    expect(entry?.billing).toBe(capabilities.billing.unit);
    if (capabilities.transports.includes("webrtc"))
      expect(capabilities.clientChannelLocked).toBe(true);
    const definition = knownVoiceProvider(fixture.providerId);
    expect(!!definition?.catalog.live).toBe(!!definition?.live);
  });

  it("sends the persona, the facts, the voice and exactly the tools its delegation kind uses", async () => {
    const { harness, session } = await begin(fixture);
    const capabilities = describeCapabilities(fixture);
    const setup = harness.peer().received()[0];
    const expectedTools =
      capabilities.delegation === "provider-native"
        ? []
        : capabilities.stopTool
          ? ["delegate", "stop_work"]
          : ["delegate"];
    expect(setup).toMatchObject({
      kind: "setup",
      model: fixture.model,
      voiceId: fixture.voiceId,
      toolNames: expectedTools,
      instructions: INSTRUCTIONS,
      sessionFacts: SESSION_FACTS,
    });
    if (setup?.kind === "setup" && setup.store !== undefined) expect(setup.store).toBe(false);
    await session.close("client");
  });

  it("keeps the key to the request headers", async () => {
    const { harness, session, events, finished } = await begin(fixture);
    harness.peer().fail("auth");
    await flush();
    await finished();
    const seen = JSON.stringify({
      answer: session.clientAnswer,
      id: session.providerSessionId,
      events,
    });
    expect(seen).not.toContain(KEY);
    expect(events.some((event) => event.type === "error")).toBe(true);
    expect(harness.keyInHeaders() ?? true).toBe(true);
  });

  it("surfaces a tool call or delegation once and delivers the ack with its status", async () => {
    const { harness, session, events, finished } = await begin(fixture);
    const peer = harness.peer();
    peer.userSpeaks("user-turn-1", "look into pricing");
    peer.delegate("call_1", "look into pricing");
    if (fixture.repeatsDelivery) peer.delegate("call_1", "look into pricing");
    await settle(harness);
    await session.send({
      type: "task.ack",
      taskId: "call_1",
      result: { status: "started", note: delegateResultNote("started") },
    });
    await session.close("client");
    await finished();
    const requests = events.filter((event) => event.type === "task.requested");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      taskId: "call_1",
      kind: "request",
      text: "look into pricing",
    });
    if (fixture.namesUserItem) {
      const finals = events.filter(
        (event) => event.type === "transcript" && event.role === "user" && event.final,
      );
      const last = finals.at(-1);
      expect(last?.type === "transcript" ? last.itemId : undefined).toBeDefined();
      expect(requests[0]?.type === "task.requested" ? requests[0].userItemId : undefined).toBe(
        last?.type === "transcript" ? last.itemId : "missing",
      );
    }
    expect(peer.received()).toContainEqual({ kind: "ack", callId: "call_1", status: "started" });
  });

  it("keeps progress silent and speaks only what it is told to say", async () => {
    const { harness, session } = await begin(fixture);
    await session.send({ type: "task.progress", text: "Searching the web." });
    await flush();
    expect(
      harness
        .peer()
        .received()
        .some((entry) => entry.kind === "say"),
    ).toBe(false);
    await session.send({ type: "task.say", kind: "result", text: "Found the pricing page." });
    await flush();
    expect(harness.peer().received()).toContainEqual({
      kind: "say",
      text: expect.stringContaining("Found the pricing page."),
    });
    await session.close("client");
  });

  it("lets the adapter truncate what was heard when the provider does not", async () => {
    const capabilities = describeCapabilities(fixture);
    const { harness, session, events } = await begin(fixture);
    const chunks: Array<{ itemId: string; generation: number }> = [];
    session.audio?.onAudio((chunk) => chunks.push(chunk));
    const peer = harness.peer();
    peer.assistantSpeaks("assistant-1", audio(2000));
    await flush();
    session.audio?.reportPlayed("assistant-1", 800);
    peer.interrupt("assistant-1");
    await flush();
    peer.assistantSpeaks("assistant-2", audio(100));
    await flush();
    const truncates = peer.received().filter((entry) => entry.kind === "truncate");
    if (capabilities.providerTruncates.includes(fixture.transport)) {
      expect(truncates).toEqual([]);
      expect(events.some((event) => event.type === "assistant.interrupted")).toBe(false);
    } else {
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "assistant.interrupted",
          itemId: "assistant-1",
          generation: 1,
        }),
      );
      expect(chunks[0]?.generation).toBe(0);
      expect(chunks.at(-1)?.generation).toBe(1);
      expect(truncates).toEqual([{ kind: "truncate", itemId: "assistant-1", playedMs: 800 }]);
    }
    await session.close("client");
  });

  it("refuses to open when the key is rejected", async () => {
    const harness = fixture.start();
    harness.refuseOpen("auth");
    const error: unknown = await harness.provider
      .open(openRequest(fixture), CONTEXT)
      .catch((e) => e);
    expect(error).toBeInstanceOf(VoiceAccountError);
    expect(error).toMatchObject({ code: "VOICE_KEY_REJECTED" });
    expect((error as Error).message).not.toContain(KEY);
  });

  it("refuses to open when the account is out of credit", async () => {
    const harness = fixture.start();
    harness.refuseOpen("quota");
    const error: unknown = await harness.provider
      .open(openRequest(fixture), CONTEXT)
      .catch((e) => e);
    expect(error).toBeInstanceOf(VoiceAccountError);
    expect(error).toMatchObject({ code: "VOICE_OUT_OF_CREDIT" });
  });

  it("turns a mid-call rate limit into a notice and keeps the call", async () => {
    const { harness, session, events, finished } = await begin(fixture);
    harness.peer().fail("rate_limit");
    await flush();
    const notable = events.filter((event) => event.type !== "session.ready");
    if (fixture.rateLimitNotice) {
      expect(notable).toEqual([{ type: "notice", code: "rate_limited" }]);
    } else {
      expect(notable).toEqual([expect.objectContaining({ code: "rate_limited", fatal: false })]);
    }
    await session.close("client");
    await finished();
    expect(events.at(-1)).toMatchObject({ type: "session.closed", reason: "client" });
  });

  it("ends the call with a fatal error and then session.closed when the key is rejected mid-call", async () => {
    const { harness, events, finished } = await begin(fixture);
    harness.peer().fail("auth");
    await finished();
    expect(events.slice(-2)).toEqual([
      expect.objectContaining({ type: "error", fatal: true, code: "auth" }),
      expect.objectContaining({ type: "session.closed", reason: "error" }),
    ]);
  });

  it("ends the stream with exactly one session.closed when the connection drops", async () => {
    const { harness, events, finished } = await begin(fixture);
    harness.peer().dropConnection();
    await finished();
    expect(events.filter((event) => event.type === "session.closed")).toHaveLength(1);
    expect(events.at(-1)?.type).toBe("session.closed");
  });

  it("returns the same usage when closed twice", async () => {
    const { session } = await begin(fixture);
    const first = await session.close("client");
    expect(await session.close("client")).toEqual(first);
  });

  it("rejects commands after the close", async () => {
    const { session } = await begin(fixture);
    await session.close("client");
    await expect(session.send({ type: "mic.mute", muted: true })).rejects.toBeInstanceOf(
      LiveVoiceError,
    );
    await expect(session.send({ type: "mic.mute", muted: true })).rejects.toMatchObject({
      code: "closed",
    });
  });

  it("allows one event consumer", async () => {
    const { session } = await begin(fixture);
    expect(() => session.events()).toThrow();
    await session.close("client");
  });

  it("reports seconds from the clock it was given without adding the startup charge", async () => {
    const { harness, session } = await begin(fixture);
    await harness.advance(5000);
    const usage = await session.close("client");
    expect(usage.seconds).toBe(5);
  });

  it.runIf(fixture.guardsOverflow)(
    "fails the session when the event buffer overflows",
    async () => {
      const { harness, consume, events, finished } = await begin(fixture, { consume: false });
      const peer = harness.peer();
      for (let i = 0; i < 2600; i += 1) peer.userSpeaks(`user-turn-${i}`, "x");
      await flush();
      consume();
      await finished();
      expect(events.slice(-2)).toEqual([
        expect.objectContaining({ type: "error", fatal: true, code: "protocol" }),
        expect.objectContaining({ type: "session.closed", reason: "error" }),
      ]);
    },
  );

  it("sends the same end-user reference on every provider request", async () => {
    const { harness, session } = await begin(fixture);
    await session.close("client");
    const refs = harness.endUserRefs();
    expect(refs.length).toBeGreaterThan(0);
    expect(new Set(refs)).toEqual(new Set([END_USER_REF]));
  });

  it("ignores a call to a tool it never offered", async () => {
    const { harness, session, events, finished } = await begin(fixture);
    harness.unknownTool?.();
    await flush();
    await session.close("client");
    await finished();
    expect(events.some((event) => event.type === "task.requested")).toBe(false);
  });
});
