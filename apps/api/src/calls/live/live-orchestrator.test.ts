import type { LiveCommand, LiveEvent } from "@rakazo/adapter-kit";
import { ScriptedLiveSession } from "@rakazo/adapters";
import type { Actor, LiveClientEvent, LiveEndReason, ThreadSnapshot } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { createLogger, createTestSink, getLogger, installLogger } from "@rakazo/logging";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import type { BotThreadTarget } from "./live-delegate-router.js";
import { createLiveOrchestrator } from "./live-orchestrator.js";
import type { LiveMeterHandle, LivePlan } from "./live-seams.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};
const plan: LivePlan = {
  sessionId: "session-1",
  callId: "call-1",
  botId: "bot-1",
  threadId: "thread-1",
  userId: "user-1",
  spaceId: "space-1",
  authSessionId: "auth-1",
  funding: "deployment",
  transport: "websocket",
  resumed: false,
};
const limits = { maxSessionSeconds: 600, idleTimeoutSeconds: 30, standbyMaxSeconds: 120 };
const target = { kind: "bot", botId: "bot-1", threadId: "thread-1", bot: {} } as BotThreadTarget;
const API_KEY = "sk-test-key-0123456789";

const callTurn = {
  id: "user-1",
  seq: 1,
  role: "user",
  runId: "run-1",
  callId: "call-1",
  blocks: [{ kind: "text", text: "look into pricing" }],
};
const thread = (status: string, messages: Array<Record<string, unknown>> = []) =>
  ({
    threadId: "thread-1",
    cursor: 5,
    olderCursor: null,
    messages: [callTurn, ...messages],
    run: status === "none" ? null : { id: "run-1", status },
  }) as unknown as ThreadSnapshot;

function createSession(transport: "webrtc" | "websocket" = "websocket") {
  return new ScriptedLiveSession({
    request: {
      apiKey: API_KEY,
      endUserRef: "ref-1",
      config: {
        model: "model-1",
        voiceId: "voice-1",
        instructions: "",
        sessionFacts: "",
        tools: [],
        turnTaking: "balanced",
        interruptible: true,
        idleTimeoutSeconds: 30,
        maxSessionSeconds: 600,
      },
      client: transport === "webrtc" ? { transport, offerSdp: "v=0" } : { transport },
      signal: new AbortController().signal,
    },
    script: {},
  });
}

function setup(
  options: {
    snapshot?: ThreadSnapshot;
    transport?: "webrtc" | "websocket";
    meter?: LiveMeterHandle & { reservedSeconds?: number };
    stillAuthorized?: () => Promise<boolean>;
    send?: (...args: unknown[]) => Promise<unknown>;
  } = {},
) {
  const session = createSession(options.transport);
  const emitted: LiveClientEvent[] = [];
  const audio: Array<[Uint8Array, number]> = [];
  const flushed: Array<[number, string]> = [];
  const sink = {
    emit: (event: LiveClientEvent) => emitted.push(event),
    audio: (pcm: Uint8Array, generation: number) => audio.push([pcm, generation]),
    flush: (generation: number, itemId: string) => flushed.push([generation, itemId]),
  };

  let gate = deferred<void>();
  const queued: Array<Record<string, unknown>> = [];
  const follow = vi.fn(async function* (_threadId: string, _cursor: number, signal: AbortSignal) {
    signal.addEventListener("abort", () => gate.resolve(), { once: true });
    while (!signal.aborted) {
      const next = queued.shift();
      if (!next) {
        await gate.promise;
        gate = deferred<void>();
        continue;
      }
      yield next;
    }
  });
  const abort = new AbortController();
  const snapshot = vi.fn(async (..._args: unknown[]) => options.snapshot ?? thread("none"));
  const send = vi.fn(
    options.send ??
      (async (..._args: unknown[]) => ({
        taskId: "t",
        runId: "run-1",
        seq: 1,
        runIds: ["run-1"],
      })),
  );
  const stop = vi.fn(async (..._args: unknown[]) => undefined);
  const hangUp = vi.fn(async (..._args: unknown[]) => ({}));
  const stash = vi.fn(async (..._args: unknown[]) => undefined);
  const stillAuthorized = vi.fn(options.stillAuthorized ?? (async () => true));
  const deps = {
    prisma: {},
    events: { follow, answerRunInput: vi.fn(async () => true) },
    jobs: { enqueue: vi.fn(async () => undefined) },
  } as unknown as RouterDeps;
  const orchestrator = createLiveOrchestrator(
    {
      plan,
      actor,
      session,
      sink,
      ...(options.meter ? { meter: options.meter } : {}),
      deps,
      limits,
      signal: abort.signal,
      stillAuthorized,
    },
    {
      resolveTarget: async () => target,
      threadOps: { snapshot, send, stop } as never,
      hangUp: hangUp as never,
      stashTranscript: stash as never,
    },
  );
  const ended = orchestrator.run();
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const emit = (event: LiveEvent) => session.emit(event);
  const feed = (event: Record<string, unknown>) => {
    queued.push(event);
    gate.resolve();
  };
  const reasons = () => emitted.flatMap((event) => (event.type === "ended" ? [event.reason] : []));
  const sent = <Type extends LiveCommand["type"]>(type: Type) =>
    session.commands.filter(
      (command): command is Extract<LiveCommand, { type: Type }> => command.type === type,
    );
  return {
    orchestrator,
    session,
    emitted,
    audio,
    flushed,
    abort,
    snapshot,
    send,
    stop,
    hangUp,
    stash,
    stillAuthorized,
    ended,
    tick,
    emit,
    feed,
    reasons,
    sent,
    follow,
  };
}

function fakeMeter(): LiveMeterHandle & { reservedSeconds: number } {
  return {
    id: "meter-1",
    reservedSeconds: 120,
    extend: vi.fn(async () => true),
    opened: vi.fn(async () => undefined),
    settle: vi.fn(async () => undefined),
  };
}

describe("live orchestrator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("captions and speech", () => {
    it("shows the person what is said, never what is said during a secret ask", async () => {
      const secret = {
        id: "bot-0",
        seq: 2,
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "ask", text: "Enter the code", input: "secret", status: "pending" }],
      };
      const t = setup({ snapshot: thread("waiting_input", [secret]) });
      await t.tick();

      t.session.userSpeaks("u1", "my code is 424242");
      await t.tick();

      expect(t.emitted.filter((event) => event.type === "caption")).toEqual([]);
      expect(t.sent("mic.mute")).toEqual([{ type: "mic.mute", muted: true }]);
      await t.orchestrator.close("hangup");
      const filed = t.hangUp.mock.calls[0]?.[3] as {
        recorder: { entries(): Array<{ text: string }> };
      };
      expect(filed.recorder.entries()).toEqual([]);
    });

    it("ignores text for an item that already ended", async () => {
      const t = setup();
      await t.tick();

      t.emit({ type: "transcript", role: "assistant", itemId: "a1", text: "Hello", final: true });
      t.emit({
        type: "transcript",
        role: "assistant",
        itemId: "a1",
        text: "Hello t",
        final: false,
      });
      await t.tick();

      expect(t.emitted.filter((event) => event.type === "caption")).toHaveLength(1);
    });

    it("keeps the end of an item that grows past the caption bound", async () => {
      const t = setup();
      await t.tick();

      t.emit({
        type: "transcript",
        role: "assistant",
        itemId: "a1",
        text: `${"a".repeat(5000)}END`,
        final: false,
      });
      await t.tick();

      const caption = t.emitted.find((event) => event.type === "caption");
      expect(caption?.type === "caption" && caption.text.endsWith("END")).toBe(true);
      expect(caption?.type === "caption" && caption.text.length).toBeLessThan(5003);
    });
  });

  describe("delegation", () => {
    it("never holds the call while a delegate waits: captions flow and the answer comes after", async () => {
      const release = deferred<void>();
      const t = setup({
        send: async () => {
          await release.promise;
          return { taskId: "t", runId: "run-1", seq: 1, runIds: ["run-1"] };
        },
      });
      await t.tick();
      t.session.userSpeaks("u1", "look into pricing");
      t.session.delegate("task-1", "pricing");
      await t.tick();

      t.emit({ type: "transcript", role: "assistant", itemId: "a1", text: "On it.", final: false });
      await t.tick();
      expect(t.emitted.some((event) => event.type === "caption" && event.text === "On it.")).toBe(
        true,
      );
      expect(t.sent("task.ack")).toEqual([]);

      release.resolve();
      await t.tick();
      expect(t.sent("task.ack")).toEqual([
        expect.objectContaining({
          taskId: "task-1",
          result: expect.objectContaining({ status: "started" }),
        }),
      ]);
    });

    it("turns the seventh request in a minute away as busy", async () => {
      const t = setup();
      await t.tick();
      for (let index = 1; index <= 7; index += 1) {
        t.session.userSpeaks(`u${index}`, `do thing ${index}`);
        t.session.delegate(`task-${index}`, `thing ${index}`);
        await t.tick(100);
      }

      const statuses = t.sent("task.ack").map((ack) => ack.result.status);
      expect(statuses.slice(0, 6)).toEqual(Array(6).fill("started"));
      expect(statuses[6]).toBe("busy");
    });

    it("waits for the transcript the model already acted on", async () => {
      const t = setup();
      await t.tick();

      t.session.emit({
        type: "task.requested",
        taskId: "task-1",
        kind: "request",
        text: "pricing",
        userItemId: "u1",
      });
      await t.tick(100);
      expect(t.send).not.toHaveBeenCalled();

      t.session.userSpeaks("u1", "look into pricing");
      await t.tick();

      expect(t.send).toHaveBeenCalledOnce();
      expect(t.send.mock.calls[0]?.[2]).toMatchObject({ text: "look into pricing" });
    });

    it("hands a delegate the request and the few turns before it, not the whole call", async () => {
      const t = setup();
      await t.tick();
      for (const [index, chatter] of ["one", "two", "three", "four", "five"].entries()) {
        t.session.userSpeaks(`c${index}`, `chatter ${chatter}`);
      }
      t.session.userSpeaks("u1", "email Dana that I am late");
      t.session.userSpeaks("later", "and one more thing");

      t.session.emit({
        type: "task.requested",
        taskId: "task-1",
        kind: "request",
        text: "email Dana",
        userItemId: "u1",
      });
      await t.tick();

      expect(t.send.mock.calls[0]?.[2]).toMatchObject({
        text: "chatter four chatter five email Dana that I am late",
      });
    });
  });

  describe("narration", () => {
    it("holds a result while the assistant talks and says it after", async () => {
      const t = setup({ snapshot: thread("running") });
      await t.tick();
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: true });

      t.feed({
        type: "thread.message.created",
        seq: 6,
        runId: "run-1",
        payload: {
          messageId: "bot-1",
          seq: 3,
          role: "bot",
          blocks: [{ kind: "text", text: "Pricing starts at ten dollars." }],
        },
      });
      t.feed({ type: "run.completed", seq: 7, runId: "run-1" });
      await t.tick(1000);
      expect(t.sent("task.say")).toEqual([]);

      t.emit({ type: "assistant.speech", itemId: "a1", speaking: false });
      await t.tick();
      expect(t.sent("task.say")).toEqual([expect.objectContaining({ kind: "result" })]);
    });
  });

  describe("limits", () => {
    it("ends a quiet call after the idle wait", async () => {
      const t = setup();
      await t.tick(29_000);
      expect(t.reasons()).toEqual([]);

      await t.tick(1000);

      await expect(t.ended).resolves.toEqual({ reason: "idle" });
      expect(t.session.closedWith).toBe("idle");
    });

    it("waits longer while work is running, and is not kept alive by it forever", async () => {
      const t = setup({ snapshot: thread("running") });
      await t.tick(100_000);
      expect(t.reasons()).toEqual([]);

      await t.tick(20_000);

      await expect(t.ended).resolves.toEqual({ reason: "idle" });
    });

    it("never runs the idle wait while someone is talking", async () => {
      const t = setup();
      await t.tick();
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: true });
      await t.tick(300_000);
      expect(t.reasons()).toEqual([]);

      t.emit({ type: "assistant.speech", itemId: "a1", speaking: false });
      await t.tick(30_000);

      await expect(t.ended).resolves.toEqual({ reason: "idle" });
    });

    it("ends at the session maximum even while someone keeps talking", async () => {
      const t = setup();
      await t.tick();
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: true });

      await t.tick(600_000);

      await expect(t.ended).resolves.toEqual({ reason: "max_length" });
    });

    it("ends when the person is no longer allowed on the call", async () => {
      let allowed = true;
      const t = setup({ stillAuthorized: async () => allowed });
      await t.tick(10_000);
      expect(t.reasons()).toEqual([]);

      allowed = false;
      await t.tick(10_000);

      await expect(t.ended).resolves.toEqual({ reason: "signed_out" });
    });

    it("ends when the server shuts down", async () => {
      const t = setup();
      await t.tick();

      t.abort.abort();
      await t.tick();

      await expect(t.ended).resolves.toEqual({ reason: "server_shutdown" });
    });
  });

  describe("metering", () => {
    it("reserves another block when 20 seconds remain, and ends softly when refused", async () => {
      const meter = fakeMeter();
      const t = setup({ meter });
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: true });
      await t.tick(99_000);
      expect(meter.extend).not.toHaveBeenCalled();

      await t.tick(1000);
      expect(meter.extend).toHaveBeenCalledOnce();
      expect(meter.opened).toHaveBeenCalledWith(t.session.providerSessionId);

      vi.mocked(meter.extend).mockResolvedValueOnce(false);
      meter.reservedSeconds = 240;
      await t.tick(120_000);

      await expect(t.ended).resolves.toEqual({ reason: "quota" });
    });

    it("settles the meter once when the provider closes the session", async () => {
      const meter = fakeMeter();
      const t = setup({ meter });
      await t.tick(5000);

      t.session.dropConnection();
      await t.tick();

      await expect(t.ended).resolves.toEqual({ reason: "provider_closed" });
      expect(meter.settle).toHaveBeenCalledOnce();
      expect(meter.settle).toHaveBeenCalledWith(expect.objectContaining({ seconds: 5 }), 5);
      expect(t.reasons()).toEqual(["provider_closed"]);
    });
  });

  describe("closing", () => {
    it("closes once however many times it is asked, and files the hang-up once", async () => {
      const meter = fakeMeter();
      const t = setup({ meter });
      await t.tick();

      await Promise.all([t.orchestrator.close("hangup"), t.orchestrator.close("idle")]);
      await t.orchestrator.close("hangup");

      await expect(t.ended).resolves.toEqual({ reason: "hangup" });
      expect(t.reasons()).toEqual(["hangup"]);
      expect(meter.settle).toHaveBeenCalledOnce();
      expect(t.hangUp).toHaveBeenCalledOnce();
    });

    it.each([
      "provider_closed",
      "provider_error",
      "server_shutdown",
    ] as const satisfies LiveEndReason[])(
      "leaves the hang-up for the call's real end after %s",
      async (reason) => {
        const t = setup();
        await t.tick();

        await t.orchestrator.close(reason);

        expect(t.hangUp).not.toHaveBeenCalled();
      },
    );

    it("keeps what was said in the thread when the call ends in a way the client may resume", async () => {
      const t = setup();
      await t.tick();
      t.session.userSpeaks("u1", "just chatting");
      t.emit({ type: "transcript", role: "assistant", itemId: "a1", text: "Sure.", final: true });
      await t.tick();

      await t.orchestrator.close("server_shutdown");

      expect(t.stash).toHaveBeenCalledOnce();
      expect(t.stash.mock.calls[0]?.[3]).toEqual({
        callId: "call-1",
        transcript: [
          expect.objectContaining({ role: "user", text: "just chatting" }),
          expect.objectContaining({ role: "bot", text: "Sure." }),
        ],
      });
    });

    it("keeps nothing in the thread when the call is over for good", async () => {
      const t = setup();
      await t.tick();

      await t.orchestrator.close("hangup");

      expect(t.stash).not.toHaveBeenCalled();
    });

    it("keeps the finished transcript for the hang-up", async () => {
      const t = setup();
      await t.tick();
      t.session.userSpeaks("u1", "hello there");
      t.emit({ type: "transcript", role: "assistant", itemId: "a1", text: "Hi!", final: true });
      await t.tick();

      await t.orchestrator.close("hangup");

      const input = t.hangUp.mock.calls[0]?.[3] as {
        callId: string;
        recorder: { entries(): Array<{ role: string; text: string }> };
      };
      expect(input.callId).toBe("call-1");
      expect(input.recorder.entries()).toEqual([
        expect.objectContaining({ role: "user", text: "hello there" }),
        expect.objectContaining({ role: "bot", text: "Hi!" }),
      ]);
    });

    it("hangs up after a goodbye once the assistant has said its own", async () => {
      const t = setup();
      await t.tick();

      t.session.userSpeaks("u1", "okay, goodbye");
      await t.tick(1000);
      expect(t.reasons()).toEqual([]);
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: true });
      t.emit({ type: "assistant.speech", itemId: "a1", speaking: false });

      await expect(t.ended).resolves.toEqual({ reason: "farewell" });
    });

    it("hangs up after a goodbye when the assistant stays silent", async () => {
      const t = setup();
      await t.tick();

      t.session.userSpeaks("u1", "okay, goodbye");
      await t.tick(19_000);
      expect(t.reasons()).toEqual([]);
      await t.tick(1000);

      await expect(t.ended).resolves.toEqual({ reason: "farewell" });
    });

    it("keeps the call when the person goes on talking after saying goodbye", async () => {
      const t = setup();
      await t.tick();

      t.session.userSpeaks("u1", "okay, goodbye");
      t.session.userSpeaks("u2", "wait, one more thing");
      await t.tick(25_000);

      expect(t.reasons()).toEqual([]);
    });
  });

  describe("websocket audio", () => {
    it("passes the microphone to the provider unless it is muted", async () => {
      const t = setup();
      await t.tick();

      t.orchestrator.writeMic(new Uint8Array([1, 2]));
      t.orchestrator.setMicMuted(true);
      t.orchestrator.writeMic(new Uint8Array([3, 4]));
      t.orchestrator.setMicMuted(false);
      t.orchestrator.writeMic(new Uint8Array([5, 6]));

      expect(t.session.mic.map((chunk) => [...chunk])).toEqual([
        [1, 2],
        [5, 6],
      ]);
      expect(t.sent("mic.mute")).toEqual([
        { type: "mic.mute", muted: true },
        { type: "mic.mute", muted: false },
      ]);
    });

    it("maps a playback report back to the item that was playing, and flushes on interruption", async () => {
      const t = setup();
      await t.tick();
      t.session.assistantSpeaks("a1", new Uint8Array([9]));
      await t.tick();
      expect(t.audio).toEqual([[new Uint8Array([9]), 0]]);

      t.orchestrator.reportPlayed(0, 1200);
      expect(t.session.played).toEqual([{ itemId: "a1", playedMs: 1200 }]);

      t.session.interrupt("a1");
      await t.tick();
      expect(t.flushed).toEqual([[1, "a1"]]);
      expect(t.emitted).toContainEqual({ type: "interrupted", itemId: "a1" });

      t.orchestrator.reportPlayed(7, 10);
      expect(t.session.played).toHaveLength(1);
    });

    it("sends nothing to the provider after the call has closed", async () => {
      const t = setup();
      await t.tick();
      await t.orchestrator.close("hangup");

      t.orchestrator.writeMic(new Uint8Array([1]));
      t.orchestrator.reportPlayed(0, 100);

      expect(t.session.mic).toEqual([]);
    });
  });

  describe("logs", () => {
    const previous = getLogger();
    afterEach(() => installLogger(previous));

    it("carry neither the provider key nor anything that was said", async () => {
      const sink = createTestSink();
      installLogger(createLogger({ service: "rakazo-api", sinks: [sink] }));
      const meter = fakeMeter();
      vi.mocked(meter.settle).mockRejectedValueOnce(new Error(`bad request with ${API_KEY}`));
      const t = setup({ meter });
      await t.tick();
      t.session.userSpeaks("u1", "my favourite word is zebra");
      t.session.delegate("task-1", "tell me about zebra");
      await t.tick();
      t.session.dropConnection();
      await t.tick();
      await t.ended;

      const logged = JSON.stringify(sink.events);
      expect(sink.events.length).toBeGreaterThan(0);
      expect(logged).not.toContain("zebra");
      expect(logged).not.toContain(API_KEY);
    });
  });
});
