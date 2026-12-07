import type { LiveCommand, LiveEvent, LiveSessionConfig, LiveUsage } from "@rakazo/adapter-kit";
import { deferred, flush } from "@rakazo/core/test-async";
import { describe, expect, it } from "vitest";
import type { LiveSocket } from "./live-socket.js";
import type { WireDialect, WireOut, WireState, WireStep } from "./wire-session.js";
import { createWireSession, MIC_BACKPRESSURE_BYTES, SPEECH_HYSTERESIS_MS } from "./wire-session.js";

class FakeSocket implements LiveSocket {
  bufferedAmount = 0;
  readonly sent: Record<string, unknown>[] = [];
  closeCodes: number[] = [];
  private onText: ((json: string) => void) | undefined;
  private onEnd: ((code: number, reason: string) => void) | undefined;

  send(json: string): void {
    this.sent.push(JSON.parse(json) as Record<string, unknown>);
  }
  close(code = 1000): void {
    this.closeCodes.push(code);
  }
  onMessage(handler: (json: string) => void): void {
    this.onText = handler;
  }
  onClose(handler: (code: number, reason: string) => void): void {
    this.onEnd = handler;
  }
  receive(message: unknown): void {
    this.onText?.(typeof message === "string" ? message : JSON.stringify(message));
  }
  end(code = 1006): void {
    this.onEnd?.(code, "");
  }
}

const CONFIG: LiveSessionConfig = {
  model: "m",
  voiceId: "v",
  instructions: "i",
  sessionFacts: "f",
  tools: [],
  turnTaking: "balanced",
  interruptible: true,
  idleTimeoutSeconds: 60,
  maxSessionSeconds: 600,
};

type Handler = (state: WireState, message: Record<string, unknown>) => WireStep;

/** A dialect whose reply to each message type is scripted by the test. */
function scriptedDialect(options: { close?: boolean; mic?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const commands: LiveCommand[] = [];
  const dialect: WireDialect = {
    setup: () => [{ type: "hello" }],
    receive: (message, state) => handlers.get(String(message.type))?.(state, message) ?? {},
    command(command): WireOut[] {
      commands.push(command);
      return [{ type: "command", command: command.type }];
    },
    ...(options.close ? { closeMessage: () => ({ type: "bye" }) } : {}),
    ...(options.mic
      ? { micMessage: (pcm: Uint8Array) => ({ type: "mic", bytes: pcm.byteLength }) }
      : {}),
  };
  return { dialect, on: (type: string, handler: Handler) => handlers.set(type, handler), commands };
}

function clock() {
  let time = 0;
  return { now: () => time, set: (ms: number) => (time = ms) };
}

function build(
  overrides: Partial<Parameters<typeof createWireSession>[0]> = {},
  dialectOptions: Parameters<typeof scriptedDialect>[0] = {},
) {
  const socket = new FakeSocket();
  const script = scriptedDialect(dialectOptions);
  const session = createWireSession({
    socket,
    dialect: script.dialect,
    config: CONFIG,
    providerSessionId: "sess-1",
    clientAnswer: { transport: "websocket" },
    withAudio: false,
    ...overrides,
  });
  const events: LiveEvent[] = [];
  const finished = (async () => {
    for await (const event of session.events()) events.push(event);
  })();
  return { socket, session, events, finished, ...script };
}

const ready = () => ({ events: [{ type: "session.ready" } as const] });
const closedEvents = (events: LiveEvent[]) =>
  events.filter((event) => event.type === "session.closed");

describe("createWireSession", () => {
  it("sends the dialect's setup first", () => {
    const { socket } = build();
    expect(socket.sent).toEqual([{ type: "hello" }]);
  });

  it("is ready after the first session.ready and reports it once", async () => {
    const { socket, on, session, events } = build();
    on("a", ready);
    socket.receive({ type: "a" });
    socket.receive({ type: "a" });
    await session.ready;
    await flush();
    expect(events.filter((event) => event.type === "session.ready")).toHaveLength(1);
  });

  it("rejects ready with the code of a fatal error that comes first", async () => {
    const { socket, on, session } = build();
    on("a", () => ({ events: [{ type: "error", fatal: true, code: "quota", message: "out" }] }));
    socket.receive({ type: "a" });
    await expect(session.ready).rejects.toMatchObject({ code: "quota" });
  });

  it("rejects ready when the socket drops first", async () => {
    const { socket, session } = build();
    socket.end();
    await expect(session.ready).rejects.toMatchObject({ code: "network" });
  });

  it("scrubs the key out of error messages", async () => {
    const { socket, on, events, finished } = build({ secrets: ["sk-hidden-key-123"] });
    on("a", () => ({
      events: [{ type: "error", fatal: true, code: "auth", message: "bad sk-hidden-key-123" }],
    }));
    socket.receive({ type: "a" });
    await finished;
    expect(JSON.stringify(events)).not.toContain("sk-hidden-key-123");
  });

  it("raises the generation on an interruption and tags the audio after it", async () => {
    const chunks: number[] = [];
    const { socket, on, session } = build({ withAudio: true });
    session.audio?.onAudio((chunk) => chunks.push(chunk.generation));
    on("audio", () => ({ audio: [{ itemId: "a1", pcm: new Uint8Array(96) }] }));
    on("barge", () => ({
      events: [{ type: "assistant.interrupted", itemId: "a1", generation: 0, playedMs: 1 }],
    }));
    socket.receive({ type: "audio" });
    socket.receive({ type: "barge" });
    socket.receive({ type: "audio" });
    expect(chunks).toEqual([0, 1]);
  });

  it("gives the dialect what was played: the report, else what was forwarded, never more", () => {
    let seen: WireState | undefined;
    const { socket, on, session } = build({ withAudio: true });
    on("audio", (state) => {
      seen = state;
      return { audio: [{ itemId: "a1", pcm: new Uint8Array(4800) }] };
    });
    socket.receive({ type: "audio" });
    expect(seen?.playedMs("a1")).toBe(100);
    session.audio?.reportPlayed("a1", 40);
    expect(seen?.playedMs("a1")).toBe(40);
    session.audio?.reportPlayed("a1", 99_999);
    expect(seen?.playedMs("a1")).toBe(100);
    expect(seen?.reportedMs("never")).toBeUndefined();
  });

  it("drops the microphone while muted and while the socket is backed up, and sends it otherwise", async () => {
    const { socket, session } = build({ withAudio: true }, { mic: true });
    const write = () => session.audio?.write(new Uint8Array(10));
    write();
    socket.bufferedAmount = MIC_BACKPRESSURE_BYTES + 1;
    write();
    socket.bufferedAmount = 0;
    await session.send({ type: "mic.mute", muted: true });
    write();
    await session.send({ type: "mic.mute", muted: false });
    write();
    expect(socket.sent.filter((frame) => frame.type === "mic")).toHaveLength(2);
  });

  it("drops an event the provider repeats by id and reports a malformed frame once", async () => {
    const { socket, on, session, events, finished } = build();
    on("a", () => ({ events: [{ type: "notice", code: "provider" }] }));
    socket.receive({ type: "a", event_id: "x" });
    socket.receive({ type: "a", event_id: "x" });
    socket.receive("not json");
    socket.receive("also not json");
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "notice")).toHaveLength(2);
  });

  it("reports an unknown message type once per type", async () => {
    const { socket, on, session, events, finished } = build();
    on("odd", () => ({ unknownType: "odd" }));
    socket.receive({ type: "odd" });
    socket.receive({ type: "odd" });
    await session.close("client");
    await finished;
    expect(events.filter((event) => event.type === "notice")).toHaveLength(1);
  });

  it("applies deferred work in the session and drops it once the session has ended", async () => {
    const later = deferred<WireStep>();
    const { socket, on, session, events, finished } = build();
    on("a", () => ({ later: later.promise }));
    socket.receive({ type: "a" });
    await session.close("client");
    later.resolve({ events: [{ type: "notice", code: "provider" }] });
    await finished;
    expect(events.map((event) => event.type)).toEqual(["session.closed"]);
  });
});

describe("derived speech", () => {
  it("starts with the first audio and ends 300 ms after the last", async () => {
    const time = clock();
    const waits: Array<ReturnType<typeof deferred<void>>> = [];
    const { socket, on, events, session } = build({
      speechEvents: "derived",
      now: time.now,
      delay: () => {
        const wait = deferred<void>();
        waits.push(wait);
        return wait.promise;
      },
    });
    on("audio", () => ({ audio: [{ itemId: "ignored", pcm: new Uint8Array(96) }] }));
    const speech = () => events.filter((event) => event.type === "assistant.speech");
    socket.receive({ type: "audio" });
    await flush();
    expect(speech()).toEqual([expect.objectContaining({ speaking: true })]);
    time.set(200);
    socket.receive({ type: "audio" });
    time.set(SPEECH_HYSTERESIS_MS);
    waits[0]?.resolve();
    await flush();
    expect(speech()).toHaveLength(1);
    time.set(200 + SPEECH_HYSTERESIS_MS);
    waits[1]?.resolve();
    await flush();
    expect(speech()).toEqual([
      expect.objectContaining({ speaking: true }),
      expect.objectContaining({ speaking: false }),
    ]);
    await session.close("client");
  });

  it("ends speech before the session closes", async () => {
    const { socket, on, events, session, finished } = build({
      speechEvents: "derived",
      delay: () => new Promise(() => undefined),
    });
    on("audio", () => ({ audio: [{ itemId: "x", pcm: new Uint8Array(96) }] }));
    socket.receive({ type: "audio" });
    await session.close("client");
    await finished;
    expect(events.map((event) => event.type)).toEqual([
      "assistant.speech",
      "assistant.speech",
      "session.closed",
    ]);
  });
});

describe("closing", () => {
  it("ends with exactly one session.closed even when the provider and the socket both close", async () => {
    const { socket, on, events, finished } = build();
    on("closed", () => ({
      events: [{ type: "session.closed", reason: "provider", usage: { seconds: 4 } }],
    }));
    socket.receive({ type: "closed" });
    socket.end(1000);
    socket.receive({ type: "closed" });
    await finished;
    expect(closedEvents(events)).toEqual([
      { type: "session.closed", reason: "provider", usage: { seconds: 4 } },
    ]);
    expect(events.at(-1)?.type).toBe("session.closed");
  });

  it("reports a dropped socket as a fatal error and then closes with error", async () => {
    const { socket, events, finished } = build();
    socket.end();
    await finished;
    expect(events).toEqual([
      expect.objectContaining({ type: "error", fatal: true, code: "network" }),
      expect.objectContaining({ type: "session.closed", reason: "error" }),
    ]);
  });

  it("asks the provider to close, takes its usage and returns the same usage again", async () => {
    const time = clock();
    const { socket, on, session } = build({ now: time.now }, { close: true });
    on("closed", () => ({
      events: [
        { type: "session.closed", reason: "client", usage: { seconds: 9, activeSeconds: 7 } },
      ],
    }));
    time.set(30_000);
    const closing = session.close("client");
    expect(socket.sent.at(-1)).toEqual({ type: "bye" });
    socket.receive({ type: "closed" });
    const usage = await closing;
    expect(usage).toEqual({ seconds: 9, activeSeconds: 7 });
    expect(await session.close("client")).toEqual(usage);
    expect(socket.closeCodes).toEqual([1000]);
  });

  it("reports the reason the caller gave even when the provider says another", async () => {
    const { socket, on, session, events, finished } = build({}, { close: true });
    on("closed", () => ({
      events: [{ type: "session.closed", reason: "provider", usage: { seconds: 1 } }],
    }));
    const closing = session.close("idle");
    socket.receive({ type: "closed" });
    await closing;
    await finished;
    expect(events.at(-1)).toMatchObject({ reason: "idle" });
  });

  it("ends at the grace deadline when the provider is silent, with the clock's seconds", async () => {
    const time = clock();
    const grace = deferred();
    const { session, events, finished } = build(
      { now: time.now, delay: () => grace.promise, closeGraceMs: 15_000 },
      { close: true },
    );
    let usage: LiveUsage | undefined;
    const closing = session.close("limit").then((value) => {
      usage = value;
    });
    await flush();
    expect(usage).toBeUndefined();
    time.set(15_400);
    grace.resolve();
    await closing;
    await finished;
    expect(usage).toEqual({ seconds: 15 });
    expect(events.at(-1)).toMatchObject({ type: "session.closed", reason: "limit" });
  });

  it("keeps the latest usage snapshot and never adds snapshots together", async () => {
    const { socket, on, session } = build();
    on("usage", (_state, message) => ({
      events: [
        { type: "usage.updated", usage: { seconds: Number(message.seconds), inputTokens: 5 } },
      ],
    }));
    socket.receive({ type: "usage", seconds: 10 });
    socket.receive({ type: "usage", seconds: 32 });
    expect(await session.close("client")).toMatchObject({ inputTokens: 5 });
  });

  it("rejects commands once the close has begun", async () => {
    const { session } = build({}, { close: true });
    void session.close("client");
    await expect(session.send({ type: "context.append", text: "x" })).rejects.toMatchObject({
      code: "closed",
    });
  });

  it("allows one event consumer", () => {
    const { session } = build();
    expect(() => session.events()).toThrow("one event consumer");
  });
});

describe("overflow", () => {
  it("fails the session with a protocol error and still ends with session.closed", async () => {
    const { socket, on, events, finished } = build({ queueCapacity: 2 });
    on("n", () => ({ events: [{ type: "notice", code: "provider" }] }));
    // The consumer is already waiting, so the first push is handed over; fill past the buffer after it stalls.
    for (let i = 0; i < 6; i += 1) socket.receive({ type: "n", event_id: `e${i}` });
    await finished;
    expect(events.slice(-2)).toEqual([
      expect.objectContaining({ type: "error", fatal: true, code: "protocol" }),
      expect.objectContaining({ type: "session.closed", reason: "error" }),
    ]);
  });
});
