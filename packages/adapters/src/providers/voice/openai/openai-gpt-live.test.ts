import type { LiveEvent, LiveOpenRequest } from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { deferred, flush } from "@rakazo/core/test-async";
import { describe, expect, it } from "vitest";
import { narrationItem } from "../../../voice/live/live-voice.prompt.js";
import { OpenAiGptLiveProvider } from "./openai-gpt-live.js";
import {
  createGptLiveDialect,
  gptLiveCreateBody,
  gptLiveSessionStart,
} from "./openai-gpt-live-dialect.js";
import {
  createDialectBench,
  createFakeClock,
  createGptLiveEmulator,
  FIXTURE_CONFIG,
  loadWireFixtures,
  replayWireFixture,
} from "./openai-gpt-live-emulator.test-support.js";

const KEY = "sk-test-gpt-live-key";
const CONTEXT = {
  operationId: "o",
  traceId: "t",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const OFFER_SDP = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const CONFIG = { ...FIXTURE_CONFIG, model: "gpt-live-1.1" };

function request(
  transport: "webrtc" | "websocket",
  overrides: Partial<LiveOpenRequest> = {},
): LiveOpenRequest {
  return {
    apiKey: KEY,
    endUserRef: "user-ref-1",
    config: CONFIG,
    client: transport === "webrtc" ? { transport, offerSdp: OFFER_SDP } : { transport },
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function start(transport: "webrtc" | "websocket", overrides: Partial<LiveOpenRequest> = {}) {
  const clock = createFakeClock();
  const emulator = createGptLiveEmulator({ apiKey: KEY, now: clock.now });
  const fetchCalls: string[] = [];
  const provider = new OpenAiGptLiveProvider({
    fetch: ((input, init) => {
      fetchCalls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return emulator.fetch(input, init);
    }) as typeof fetch,
    connect: emulator.connect,
    now: clock.now,
    delay: clock.delay,
  });
  const session = await provider.open(request(transport, overrides), CONTEXT);
  const events: LiveEvent[] = [];
  const finished = (async () => {
    for await (const event of session.events()) events.push(event);
  })();
  await flush();
  return { clock, emulator, provider, session, events, finished, fetchCalls };
}

const MIC = new Uint8Array(960);

describe("GPT-Live inbound mapping", () => {
  it.each(loadWireFixtures("gpt-live"))("%s", async (_name, fixture) => {
    const outcome = await replayWireFixture(createGptLiveDialect({ transport: "webrtc" }), fixture);
    expect(outcome).toEqual({
      events: [],
      audio: [],
      send: [],
      ...fixture.expect,
    });
  });
});

describe("GPT-Live outbound frames", () => {
  it("builds the create body for a browser call", () => {
    expect(gptLiveCreateBody(CONFIG, OFFER_SDP, "user-ref-1")).toEqual({
      session: {
        model: "gpt-live-1.1",
        instructions: "Static persona.",
        input: [
          {
            type: "message",
            role: "developer",
            content: [{ type: "input_text", text: "Bot: Ada" }],
          },
        ],
        delegation: { type: "client", acknowledgement_delay_ms: 0 },
        store: false,
        audio: { output: { voice: "marin" } },
        idle_timeout_s: 60,
        wake_policy: { type: "speech", vad_threshold: 0.5 },
        safety_identifier: "user-ref-1",
        client: { data_channel: { allowed_client_events: [], allowed_server_events: [] } },
      },
      transport: { type: "webrtc", sdp: OFFER_SDP },
    });
  });

  it("keeps the standby timeout within the provider's range and omits empty facts", () => {
    const body = gptLiveCreateBody(
      { ...CONFIG, idleTimeoutSeconds: 2, sessionFacts: " " },
      OFFER_SDP,
      "r",
    );
    expect(body.session).toMatchObject({ idle_timeout_s: 5 });
    expect(body.session).not.toHaveProperty("input");
  });

  it("starts a server held session with the audio format and no tools", () => {
    expect(gptLiveSessionStart(CONFIG)).toEqual({
      type: "session.start",
      event_id: "start-1",
      session: {
        model: "gpt-live-1.1",
        instructions: "Static persona.",
        input: [
          {
            type: "message",
            role: "developer",
            content: [{ type: "input_text", text: "Bot: Ada" }],
          },
        ],
        delegation: { type: "client", acknowledgement_delay_ms: 0 },
        store: false,
        audio: { format: { type: "audio/pcm", rate: 24000 }, output: { voice: "marin" } },
      },
    });
  });

  it("maps every command to its append, mute or close frame", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "websocket" }));
    await bench.receive({
      type: "session.delegation.created",
      offset_ms: 0,
      delegation: { id: "del_1", type: "delegation", target: "client" },
    });
    const result = { status: "started", note: "Started." } as const;
    expect(bench.command({ type: "task.ack", taskId: "del_1", result })).toEqual([
      { type: "session.thinking.append", delegation_id: "del_1", content: "Started." },
    ]);
    expect(bench.command({ type: "task.progress", text: "Reading", taskId: "del_1" })).toEqual([
      {
        type: "session.thinking.append",
        delegation_id: "del_1",
        content: narrationItem("status", "Reading"),
      },
    ]);
    expect(bench.command({ type: "task.say", kind: "result", text: "Done" })).toEqual([
      {
        type: "session.commentary.append",
        delegation_id: null,
        content: narrationItem("result", "Done"),
      },
    ]);
    expect(bench.command({ type: "context.append", text: "The user stopped the work." })).toEqual([
      {
        type: "session.thinking.append",
        delegation_id: null,
        content: "The user stopped the work.",
      },
    ]);
    expect(bench.command({ type: "mic.mute", muted: true })).toEqual([
      { type: "session.input_audio.mute" },
    ]);
    expect(bench.command({ type: "mic.mute", muted: false })).toEqual([
      { type: "session.input_audio.unmute" },
    ]);
  });

  it("appends to no delegation the provider has not announced, and caps spoken text", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "webrtc" }));
    const [frame] = bench.command({
      type: "task.say",
      kind: "result",
      text: "x".repeat(5000),
      taskId: "del_unknown",
    });
    expect(frame).toMatchObject({ type: "session.commentary.append", delegation_id: null });
    expect(String((frame as { content: string }).content).length).toBeLessThanOrEqual(1800);
  });
});

describe("GPT-Live delegation text", () => {
  async function delegate(
    bench: ReturnType<typeof createDialectBench>,
    id: string,
    offsetMs: number,
  ) {
    return bench.receive({
      type: "session.delegation.created",
      offset_ms: offsetMs,
      delegation: { id, type: "delegation", target: "client" },
    });
  }
  const fragment = (role: "input" | "output", delta: string, start: number, end: number) => ({
    type: `session.${role}_transcript.delta`,
    delta,
    start_ms: start,
    end_ms: end,
  });

  it("waits for fragments that arrive after the delegation event", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "webrtc" }));
    const settle = deferred();
    bench.waitWith(() => settle.promise);
    await bench.receive(fragment("input", "Check the ", 1000, 1300));
    const pending = delegate(bench, "del_1", 1600);
    await bench.receive(fragment("input", "calendar", 1300, 1600));
    settle.resolve();
    const outcome = await pending;
    expect(outcome.events).toContainEqual(
      expect.objectContaining({
        type: "task.requested",
        taskId: "del_1",
        text: "Check the calendar",
      }),
    );
  });

  it("reads only what the user said since the assistant last spoke, and keeps later speech for the next delegation", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "webrtc" }));
    await bench.receive(fragment("input", "Old question", 0, 500));
    await bench.receive(fragment("output", "Here you go.", 600, 1000));
    await bench.receive(fragment("input", "Now do this", 1100, 1500));
    await bench.receive(fragment("input", " and then that", 4000, 4400));
    const first = await delegate(bench, "del_1", 1500);
    expect(first.events.at(-1)).toMatchObject({ type: "task.requested", text: "Now do this" });
    const second = await delegate(bench, "del_2", 4400);
    expect(second.events.at(-1)).toMatchObject({ type: "task.requested", text: "and then that" });
  });

  it("still emits a delegation when nothing was said, so the server can ask what was meant", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "webrtc" }));
    const outcome = await delegate(bench, "del_1", 0);
    expect(outcome.events).toEqual([
      { type: "task.requested", taskId: "del_1", kind: "request", text: "" },
    ]);
  });

  it("drops a delegation that arrives after the session ended", async () => {
    const bench = createDialectBench(createGptLiveDialect({ transport: "webrtc" }));
    const controller = new AbortController();
    const settle = deferred();
    const state = { ...bench.state, signal: controller.signal };
    const dialect = createGptLiveDialect({ transport: "webrtc" });
    const step = dialect.receive(
      { type: "session.delegation.created", offset_ms: 0, delegation: { id: "del_1" } },
      { ...state, delay: () => settle.promise },
    );
    controller.abort();
    settle.resolve();
    expect(await step.later).toEqual({});
  });
});

describe("GPT-Live open over webrtc", () => {
  it("creates the session with the safety identifier and attaches a sideband that sends no session.start", async () => {
    const { emulator, session, fetchCalls, events } = await start("webrtc");
    expect(fetchCalls).toEqual(["POST https://api.openai.com/v1/live/sessions"]);
    expect(emulator.creates).toHaveLength(1);
    expect(emulator.requestHeaders.map((headers) => headers["openai-safety-identifier"])).toEqual([
      "user-ref-1",
      "user-ref-1",
    ]);
    expect(emulator.sent.some((message) => message.type === "session.start")).toBe(false);
    expect(session.clientAnswer).toMatchObject({ transport: "webrtc" });
    expect(session.audio).toBeUndefined();
    expect(events[0]).toEqual({ type: "session.ready" });
  });

  it("never retries the create call", async () => {
    const calls: string[] = [];
    const provider = new OpenAiGptLiveProvider({
      fetch: (async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response('{"error":{"message":"down"}}', { status: 503 });
      }) as typeof fetch,
    });
    await expect(provider.open(request("webrtc"), CONTEXT)).rejects.toMatchObject({
      name: "VoiceProviderUnavailableError",
    });
    expect(calls).toHaveLength(1);
  });

  it("retries the sideband and succeeds on the third try", async () => {
    const clock = createFakeClock();
    const emulator = createGptLiveEmulator({ apiKey: KEY, now: clock.now });
    emulator.failAttach(2);
    const provider = new OpenAiGptLiveProvider({
      fetch: emulator.fetch,
      connect: emulator.connect,
      now: clock.now,
      delay: async () => undefined,
    });
    const session = await provider.open(request("webrtc"), CONTEXT);
    expect(session.providerSessionId).toBe(emulator.sessionId());
    expect(emulator.released).toEqual([]);
  });

  it("releases the session and reports a network failure when the sideband never attaches", async () => {
    const emulator = createGptLiveEmulator({ apiKey: KEY });
    emulator.failAttach(3);
    const provider = new OpenAiGptLiveProvider({
      fetch: emulator.fetch,
      connect: emulator.connect,
      delay: async () => undefined,
    });
    const error: unknown = await provider.open(request("webrtc"), CONTEXT).catch((e) => e);
    expect(error).toBeInstanceOf(LiveVoiceError);
    expect(error).toMatchObject({ code: "network" });
    expect(emulator.released).toHaveLength(1);
  });

  it("releases the session when the provider's answer is not an SDP", async () => {
    const provider = new OpenAiGptLiveProvider({
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return new Response(
          JSON.stringify({ session: { id: "live_9" }, transport: { type: "webrtc", sdp: "nope" } }),
          { status: 201 },
        );
      }) as typeof fetch,
    });
    await expect(provider.open(request("webrtc"), CONTEXT)).rejects.toMatchObject({
      code: "protocol",
    });
  });

  it("refuses an offer that carries video before any request is made", async () => {
    const calls: string[] = [];
    const provider = new OpenAiGptLiveProvider({
      fetch: (async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response("{}", { status: 500 });
      }) as typeof fetch,
    });
    await expect(
      provider.open(
        request("webrtc", {
          client: { transport: "webrtc", offerSdp: "v=0\r\nm=video 9 RTP/AVP 96\r\n" },
        }),
        CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(calls).toEqual([]);
  });
});

describe("GPT-Live open over a server held socket", () => {
  it("sends session.start first and is ready only after session.started", async () => {
    const { emulator, session, events } = await start("websocket");
    expect(emulator.sent[0]).toMatchObject({ type: "session.start" });
    expect(session.providerSessionId).toBe(emulator.sessionId());
    expect(session.clientAnswer).toEqual({ transport: "websocket" });
    expect(events[0]).toEqual({ type: "session.ready" });
  });

  it("forwards the microphone as base64 and stops forwarding while muted", async () => {
    const { emulator, session } = await start("websocket");
    session.audio?.write(MIC);
    await session.send({ type: "mic.mute", muted: true });
    session.audio?.write(MIC);
    await flush();
    expect(emulator.peer.received().filter((entry) => entry.kind === "mic")).toEqual([
      { kind: "mic", bytes: 960 },
    ]);
    expect(emulator.peer.received()).toContainEqual({ kind: "mute", muted: true });
  });

  it("hands output audio to the client as it arrives", async () => {
    const { emulator, session } = await start("websocket");
    const chunks: number[] = [];
    session.audio?.onAudio((chunk) => chunks.push(chunk.pcm.byteLength));
    emulator.peer.assistantSpeaks("assistant-1", new Uint8Array(480));
    await flush();
    expect(chunks).toEqual([480]);
  });
});

describe("GPT-Live session", () => {
  it("turns an event it does not know into one notice, however often it repeats", async () => {
    const { emulator, session, events, finished } = await start("webrtc");
    emulator.emit({ type: "session.something_new" });
    emulator.emit({ type: "session.something_new" });
    await flush();
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "notice")).toEqual([
      { type: "notice", code: "provider" },
    ]);
  });

  it("drops an event the provider replays by id", async () => {
    const { emulator, session, events, finished } = await start("webrtc");
    for (let i = 0; i < 2; i += 1) {
      emulator.emit({
        type: "session.input_transcript.delta",
        event_id: "dup-1",
        delta: "hi",
        start_ms: 0,
        end_ms: 100,
      });
    }
    await flush();
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "transcript")).toHaveLength(1);
  });

  it("derives speech from reflected audio and ends it 300 ms after the last chunk", async () => {
    const { emulator, clock, events, session } = await start("webrtc");
    const speech = () => events.filter((event) => event.type === "assistant.speech");
    emulator.peer.assistantSpeaks("a", new Uint8Array(4800));
    await flush();
    expect(speech()).toEqual([expect.objectContaining({ speaking: true })]);
    await clock.advance(200);
    emulator.peer.assistantSpeaks("a", new Uint8Array(4800));
    await clock.advance(200);
    expect(speech()).toHaveLength(1);
    await clock.advance(150);
    expect(speech()).toEqual([
      expect.objectContaining({ speaking: true }),
      expect.objectContaining({ speaking: false }),
    ]);
    await session.close("client");
  });

  it("never reports an interruption of its own", async () => {
    const { emulator, events, session, finished } = await start("websocket");
    emulator.peer.assistantSpeaks("a", new Uint8Array(4800));
    emulator.peer.interrupt("a");
    emulator.peer.userSpeaks("u", "stop");
    await flush();
    await session.close("client");
    await finished;
    expect(events.some((event) => event.type === "assistant.interrupted")).toBe(false);
  });

  it("keeps the latest usage snapshot and never adds them", async () => {
    const { emulator, session, finished } = await start("webrtc");
    emulator.usage({ seconds: 10, active: 8, paused: 2 });
    emulator.usage({ seconds: 32, active: 20, paused: 12 });
    await flush();
    const usage = await session.close("client");
    await finished;
    expect(usage).toMatchObject({ activeSeconds: 20, pausedSeconds: 12 });
  });

  it("sends session.close and takes the provider's usage when it answers", async () => {
    const { emulator, clock, session } = await start("webrtc");
    await clock.advance(9000);
    const usage = await session.close("client");
    expect(emulator.peer.received()).toContainEqual({ kind: "close" });
    expect(usage.seconds).toBe(9);
  });

  it("ends at the grace deadline when the provider never confirms the close", async () => {
    const { emulator, clock, session } = await start("webrtc");
    emulator.holdClose();
    let settled = false;
    const closing = session.close("client").then((usage) => {
      settled = true;
      return usage;
    });
    await clock.advance(14_000);
    expect(settled).toBe(false);
    await clock.advance(1500);
    expect((await closing).seconds).toBe(15);
  });

  it("surfaces an unexpected close of the sideband as a fatal error", async () => {
    const { emulator, events, finished } = await start("webrtc");
    emulator.peer.dropConnection();
    await finished;
    expect(events.at(-1)).toMatchObject({ type: "session.closed", reason: "provider" });
  });

  it("rejects commands after the close", async () => {
    const { session } = await start("webrtc");
    await session.close("client");
    await expect(session.send({ type: "context.append", text: "late" })).rejects.toMatchObject({
      code: "closed",
    });
  });
});

describe("GPT-Live refusals", () => {
  it("never puts the key in a provider message", async () => {
    const { emulator, session, finished, events } = await start("websocket");
    emulator.peer.fail("auth");
    await finished;
    expect(JSON.stringify(events)).not.toContain(KEY);
    expect(session.providerSessionId).not.toContain(KEY);
  });
});
