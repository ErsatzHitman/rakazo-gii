import type { LiveEvent, LiveOpenRequest, LiveSessionConfig } from "@rakazo/adapter-kit";
import { VoiceAccountError } from "@rakazo/adapter-kit";
import { flush } from "@rakazo/core/test-async";
import { describe, expect, it } from "vitest";
import { narrationItem } from "../../../voice/live/live-voice.prompt.js";
import { LIVE_VOICE_TOOLS } from "../../../voice/live/live-voice.tool-definition.js";
import { pcmToBase64 } from "../../../voice/live/realtime-wire/pcm.js";
import {
  createDialectBench,
  createFakeClock,
  FIXTURE_CONFIG,
  loadWireFixtures,
  replayWireFixture,
} from "./openai-gpt-live-emulator.test-support.js";
import { OpenAiRealtimeProvider } from "./openai-realtime.js";
import { createRealtimeDialect, realtimeSessionUpdate } from "./openai-realtime-dialect.js";
import { createRealtimeEmulator } from "./openai-realtime-emulator.test-support.js";

const KEY = "sk-test-realtime-key";
const CONTEXT = {
  operationId: "o",
  traceId: "t",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const CONFIG: LiveSessionConfig = { ...FIXTURE_CONFIG, model: "gpt-realtime-2.1-mini" };

function request(config: LiveSessionConfig = CONFIG): LiveOpenRequest {
  return {
    apiKey: KEY,
    endUserRef: "user-ref-1",
    config,
    client: { transport: "websocket" },
    signal: new AbortController().signal,
  };
}

async function start(config: LiveSessionConfig = CONFIG) {
  const clock = createFakeClock();
  const emulator = createRealtimeEmulator({ apiKey: KEY });
  const provider = new OpenAiRealtimeProvider({
    connect: emulator.connect,
    now: clock.now,
    delay: clock.delay,
  });
  const session = await provider.open(request(config), CONTEXT);
  const events: LiveEvent[] = [];
  const finished = (async () => {
    for await (const event of session.events()) events.push(event);
  })();
  const chunks: Array<{ itemId: string; generation: number; bytes: number }> = [];
  session.audio?.onAudio((chunk) =>
    chunks.push({
      itemId: chunk.itemId,
      generation: chunk.generation,
      bytes: chunk.pcm.byteLength,
    }),
  );
  await flush();
  return { clock, emulator, provider, session, events, finished, chunks };
}

/** `ms` of 24 kHz PCM16 silence. */
const audio = (ms: number) => new Uint8Array(ms * 48);

describe("Realtime inbound mapping", () => {
  it.each(loadWireFixtures("realtime"))("%s", async (_name, fixture) => {
    const outcome = await replayWireFixture(createRealtimeDialect(), fixture);
    const { sendTypes, send: expectedSend, ...expected } = fixture.expect;
    const { send, ...observed } = outcome;
    expect(observed).toEqual({ events: [], audio: [], ...expected });
    expect(sendTypes ? send.map((frame) => frame.type) : send).toEqual(
      sendTypes ?? expectedSend ?? [],
    );
  });
});

describe("Realtime session.update", () => {
  it("sets the audio, turn detection and exactly the tools of the config", () => {
    expect(realtimeSessionUpdate(CONFIG)).toEqual({
      type: "session.update",
      session: {
        type: "realtime",
        output_modalities: ["audio"],
        instructions: "Static persona.",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            transcription: { model: "gpt-4o-mini-transcribe" },
            noise_reduction: null,
            turn_detection: {
              type: "semantic_vad",
              eagerness: "auto",
              create_response: true,
              interrupt_response: true,
            },
          },
          output: { format: { type: "audio/pcm", rate: 24000 }, voice: "marin" },
        },
        tools: LIVE_VOICE_TOOLS.map((tool) => ({
          type: "function",
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        })),
        tool_choice: "auto",
        tracing: null,
      },
    });
  });

  it.each([
    ["patient", "low"],
    ["balanced", "auto"],
    ["quick", "high"],
  ] as const)("maps %s turn taking to %s eagerness", (turnTaking, eagerness) => {
    const frame = realtimeSessionUpdate({ ...CONFIG, turnTaking, interruptible: false }) as {
      session: { audio: { input: { turn_detection: Record<string, unknown> } } };
    };
    expect(frame.session.audio.input.turn_detection).toMatchObject({
      eagerness,
      interrupt_response: false,
    });
  });

  it("offers only the tools it was given", () => {
    const frame = realtimeSessionUpdate({ ...CONFIG, tools: LIVE_VOICE_TOOLS.slice(0, 1) }) as {
      session: { tools: Array<{ name: string }> };
    };
    expect(frame.session.tools.map((tool) => tool.name)).toEqual(["delegate"]);
  });
});

describe("Realtime open", () => {
  it("connects with the model in the URL and the headers, and sends the facts as context without a response", async () => {
    const { emulator, session, events } = await start();
    expect(emulator.urls).toEqual(["wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini"]);
    expect(emulator.requestHeaders[0]).toEqual({
      authorization: `Bearer ${KEY}`,
      "openai-safety-identifier": "user-ref-1",
    });
    expect(emulator.sent.map((frame) => frame.type)).toEqual([
      "session.update",
      "conversation.item.create",
    ]);
    expect(emulator.sent[1]).toEqual({
      type: "conversation.item.create",
      item: { type: "message", role: "user", content: [{ type: "input_text", text: "Bot: Ada" }] },
    });
    expect(session.providerSessionId).toMatch(/^sess_/);
    expect(events[0]).toEqual({ type: "session.ready" });
  });

  it("maps a refused upgrade to the account error", async () => {
    const emulator = createRealtimeEmulator({ apiKey: KEY });
    emulator.refuseNext("auth");
    const provider = new OpenAiRealtimeProvider({ connect: emulator.connect });
    const error: unknown = await provider.open(request(), CONTEXT).catch((e) => e);
    expect(error).toBeInstanceOf(VoiceAccountError);
    expect(error).toMatchObject({ code: "VOICE_KEY_REJECTED" });
  });

  it("refuses a transport it does not run", async () => {
    const provider = new OpenAiRealtimeProvider({});
    await expect(
      provider.open({ ...request(), client: { transport: "webrtc", offerSdp: "v=0" } }, CONTEXT),
    ).rejects.toMatchObject({ code: "protocol" });
  });
});

describe("Realtime commands", () => {
  it("answers a call with the result and then asks for the reply", async () => {
    const bench = createDialectBench(createRealtimeDialect());
    expect(
      bench.command({
        type: "task.ack",
        taskId: "call_1",
        result: { status: "started", note: "Started." },
      }),
    ).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: "call_1",
          output: JSON.stringify({ status: "started", note: "Started." }),
        },
      },
      { type: "response.create" },
    ]);
  });

  it("holds the reply to a call until the response in flight is done", async () => {
    const bench = createDialectBench(createRealtimeDialect());
    await bench.receive({ type: "response.created", response: { id: "resp_1" } });
    const frames = bench.command({
      type: "task.ack",
      taskId: "call_1",
      result: { status: "started", note: "Started." },
    });
    expect(frames.map((frame) => frame.type)).toEqual(["conversation.item.create"]);
    const done = await bench.receive({
      type: "response.done",
      response: { id: "resp_1", status: "completed" },
    });
    expect(done.send).toEqual([{ type: "response.create" }]);
  });

  it("frames progress as a quiet item and speaks a say only when nothing is in flight", async () => {
    const bench = createDialectBench(createRealtimeDialect());
    expect(bench.command({ type: "task.progress", text: "Reading the page" })).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "system",
          content: [{ type: "input_text", text: narrationItem("status", "Reading the page") }],
        },
      },
    ]);
    const idle = bench.command({ type: "task.say", kind: "result", text: "Done" });
    expect(idle.map((frame) => frame.type)).toEqual([
      "conversation.item.create",
      "response.create",
    ]);
    await bench.receive({ type: "response.created", response: { id: "resp_1" } });
    const busy = bench.command({ type: "task.say", kind: "result", text: "Done" });
    expect(busy.map((frame) => frame.type)).toEqual(["conversation.item.create"]);
  });

  it("adds context without a response", () => {
    const bench = createDialectBench(createRealtimeDialect());
    expect(bench.command({ type: "context.append", text: "The user stopped the work." })).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "system",
          content: [{ type: "input_text", text: "The user stopped the work." }],
        },
      },
    ]);
  });

  it("stops forwarding the microphone while muted", async () => {
    const { emulator, session } = await start();
    session.audio?.write(audio(20));
    await session.send({ type: "mic.mute", muted: true });
    session.audio?.write(audio(20));
    await session.send({ type: "mic.mute", muted: false });
    session.audio?.write(audio(20));
    await flush();
    expect(emulator.micBytes()).toBe(1920);
  });
});

describe("Realtime barge-in", () => {
  it("truncates to what the client played and drops the rest of the cancelled response", async () => {
    const { emulator, session, events, chunks } = await start();
    emulator.peer.assistantSpeaks("item_a1", audio(2000));
    await flush();
    session.audio?.reportPlayed("item_a1", 800);
    emulator.peer.interrupt("item_a1");
    await flush();
    emulator.emit({
      type: "response.output_audio.delta",
      response_id: "resp_1",
      item_id: "item_a1",
      delta: pcmToBase64(audio(100)),
    });
    await flush();
    expect(emulator.peer.received()).toContainEqual({
      kind: "truncate",
      itemId: "item_a1",
      playedMs: 800,
    });
    expect(events).toContainEqual({
      type: "assistant.interrupted",
      itemId: "item_a1",
      generation: 1,
      playedMs: 800,
    });
    expect(chunks).toHaveLength(1);
  });

  it("never truncates above the audio it forwarded", async () => {
    const { emulator, session } = await start();
    emulator.peer.assistantSpeaks("item_a1", audio(500));
    await flush();
    session.audio?.reportPlayed("item_a1", 99_999);
    emulator.peer.interrupt("item_a1");
    await flush();
    expect(emulator.peer.received()).toContainEqual({
      kind: "truncate",
      itemId: "item_a1",
      playedMs: 500,
    });
  });

  it("does not interrupt when the config says the assistant may not be interrupted", async () => {
    const { emulator, events } = await start({ ...CONFIG, interruptible: false });
    emulator.peer.assistantSpeaks("item_a1", audio(500));
    emulator.peer.interrupt("item_a1");
    await flush();
    expect(events.some((event) => event.type === "assistant.interrupted")).toBe(false);
    expect(emulator.peer.received().some((entry) => entry.kind === "truncate")).toBe(false);
  });

  it("does not interrupt once the client has played everything", async () => {
    const { emulator, session, events } = await start();
    emulator.peer.assistantSpeaks("item_a1", audio(500));
    await flush();
    session.audio?.reportPlayed("item_a1", 500);
    emulator.finishResponse();
    emulator.peer.userSpeaks("item_u1", "thanks");
    await flush();
    expect(events.some((event) => event.type === "assistant.interrupted")).toBe(false);
  });
});

describe("Realtime tool calls", () => {
  it("surfaces a call once when it arrives as arguments and again inside response.done", async () => {
    const { emulator, events, session, finished } = await start();
    emulator.peer.userSpeaks("item_u1", "look into pricing");
    emulator.peer.delegate("call_1", "look into pricing");
    await flush();
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "task.requested")).toEqual([
      {
        type: "task.requested",
        taskId: "call_1",
        kind: "request",
        text: "look into pricing",
        userItemId: "item_u1",
      },
    ]);
  });

  it("counts the calls to tools it never offered", async () => {
    const dialect = createRealtimeDialect();
    const bench = createDialectBench(dialect);
    await bench.receive({
      type: "response.function_call_arguments.done",
      call_id: "call_9",
      name: "other_tool",
      arguments: "{}",
    });
    expect(dialect.ignoredToolCalls()).toBe(1);
  });

  it("turns an event it does not know into one notice", async () => {
    const { emulator, events, session, finished } = await start();
    emulator.emit({ type: "session.something_new" });
    emulator.emit({ type: "session.something_new" });
    await flush();
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "notice")).toEqual([
      { type: "notice", code: "provider" },
    ]);
  });
});
