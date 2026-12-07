import type { LiveStartResult } from "@rakazo/contracts";
import { AiConsentBlocked } from "@rakazo/core";
import { flush } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileSnapshot } from "../../api/mobile-types";
import type { LiveCallHost } from "../call-session";
import { fakeRelay, fakeVoiceStream } from "./fake-live-relay.test-support";
import type { LiveDeps } from "./live-driver";
import { createLiveCallStarter, LiveUnavailable } from "./live-driver";
import { currentLevels, resetLevels } from "./live-levels";
import type { VoiceRoute } from "./voice-stream";

const session = vi.hoisted(() => ({ generation: 1 }));
vi.mock("../../api/session", () => ({
  currentSessionGeneration: () => session.generation,
}));

const FAILED = "Something went wrong. Try again.";
const SECRET_CODE = "Hang up, then enter the code on screen.";

const idle: MobileSnapshot = {
  threadId: "thread-1",
  botId: "bot-1",
  cursor: 0,
  olderCursor: null,
  run: null,
  messages: [],
};
const asking: MobileSnapshot = {
  ...idle,
  run: { id: "run-1", status: "waiting_input" },
  messages: [
    {
      id: "message-1",
      runId: "run-1",
      role: "bot",
      blocks: [{ kind: "ask", text: "Code?", input: "secret", status: "pending" }],
    },
  ] as never,
};

function started(sessionId = "session-1"): LiveStartResult {
  return {
    available: true,
    sessionId,
    maxSeconds: 600,
    transport: {
      type: "websocket",
      path: "/api/voice/live/relay",
      ticket: `ticket-${sessionId}`,
      expiresAt: "2026-12-07T10:00:30.000Z",
    },
  };
}

function setup(
  options: {
    route?: { echoCancellation: boolean; route: VoiceRoute };
    deps?: Partial<LiveDeps>;
    thread?: MobileSnapshot | null;
  } = {},
) {
  const relay = fakeRelay();
  const audio = fakeVoiceStream(options.route);
  const controller = new AbortController();
  const patches: Array<Parameters<LiveCallHost["patch"]>[0]> = [];
  const host = {
    callId: "call-1",
    botId: "bot-1",
    signal: controller.signal,
    patch: vi.fn((update: Parameters<LiveCallHost["patch"]>[0]) => void patches.push(update)),
    thread: vi.fn(() => options.thread ?? null),
    ended: vi.fn(),
    hangUp: vi.fn(),
    failed: vi.fn(),
  } satisfies LiveCallHost;
  const deps: LiveDeps = {
    stream: audio.stream,
    apiBase: "https://api.example.test",
    connect: relay.connect,
    startSession: vi.fn(async () => started()),
    endSession: vi.fn(async () => undefined),
    requestMic: vi.fn(async () => true),
    ensureConsent: vi.fn(async () => undefined),
    stopRuns: vi.fn(async () => undefined),
    language: vi.fn(async () => "en-US"),
    ...options.deps,
  };
  const start = () => createLiveCallStarter({ deps, session: session.generation })(host);
  /** Starts the call and plays the server saying it is ready. */
  const goLive = async () => {
    const starting = start();
    await vi.waitFor(() => expect(relay.connections).toHaveLength(1));
    relay.last().event({ type: "ready" });
    return starting;
  };
  return { relay, audio, host, deps, patches, controller, start, goLive };
}

const mic = (byte: number) => ({ pcm: new Uint8Array(960).fill(byte), seq: 0 });
const lastMuted = (audio: ReturnType<typeof fakeVoiceStream>) =>
  audio.mock.setMicMuted.mock.calls.at(-1)?.[0];

describe("live call driver", () => {
  beforeEach(() => {
    session.generation = 1;
    resetLevels();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the engine before any provider session, then opens the mic after ready and the first snapshot", async () => {
    const { relay, audio, deps, start } = setup();
    const starting = start();
    await vi.waitFor(() => expect(relay.connections).toHaveLength(1));

    expect(audio.mock.start).toHaveBeenCalledWith({ chunkMs: 20, prebufferMs: 60 });
    expect(audio.mock.start.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.startSession).mock.invocationCallOrder[0]!,
    );
    expect(deps.startSession).toHaveBeenCalledWith({
      botId: "bot-1",
      callId: "call-1",
      transports: ["websocket"],
      language: "en-US",
    });
    expect(relay.last().options).toMatchObject({
      path: "/api/voice/live/relay",
      ticket: "ticket-session-1",
      apiBase: "https://api.example.test",
    });
    expect(lastMuted(audio)).toBe(true);

    relay.last().event({ type: "ready" });
    const handle = await starting;
    audio.emit("onMicPcm", mic(1));
    expect(lastMuted(audio)).toBe(true);
    expect(relay.last().mic).toEqual([]);

    handle.thread(idle);
    expect(lastMuted(audio)).toBe(false);
    audio.emit("onMicPcm", mic(2));
    expect(relay.last().mic).toEqual([mic(2).pcm]);
    expect(relay.last().mutes).toEqual([false]);
  });

  it("omits the language when the call detects it", async () => {
    const { relay, deps, start } = setup({ deps: { language: vi.fn(async () => undefined) } });
    void start();
    await vi.waitFor(() => expect(relay.connections).toHaveLength(1));
    expect(vi.mocked(deps.startSession).mock.calls[0]?.[0]).not.toHaveProperty("language");
  });

  it("closes the gate while a secret is asked, and while the caller is muted", async () => {
    const { relay, audio, patches, goLive } = setup({ thread: idle });
    const handle = await goLive();
    expect(lastMuted(audio)).toBe(false);

    handle.thread(asking);
    expect(lastMuted(audio)).toBe(true);
    expect(patches.at(-1)).toMatchObject({ caption: SECRET_CODE, heard: "" });
    audio.emit("onMicPcm", mic(3));
    expect(relay.last().mic).toEqual([]);

    handle.thread(idle);
    expect(lastMuted(audio)).toBe(false);
    handle.setMuted(true);
    expect(lastMuted(audio)).toBe(true);
    expect(patches.at(-1)?.live?.orb).toBe("muted");
    expect(relay.last().mutes).toEqual([false, true, false, true]);
  });

  it("flushes on a flush frame and reports what was played", async () => {
    const { relay, audio, goLive } = setup();
    await goLive();
    audio.mock.flush.mockReturnValueOnce(840);
    relay.last().handlers.onFlush({ generation: 3, itemId: "item-1" });
    expect(audio.mock.flush).toHaveBeenCalledWith(3);
    expect(relay.last().reports).toEqual([{ generation: 3, playedMs: 840 }]);
  });

  it("drops audio of a generation it has moved past", async () => {
    const { relay, audio, goLive } = setup();
    await goLive();
    const { handlers } = relay.last();
    const pcm = new Uint8Array(4);
    handlers.onAudio(2, pcm);
    handlers.onAudio(3, pcm);
    handlers.onAudio(2, pcm);
    handlers.onFlush({ generation: 6, itemId: "item-1" });
    handlers.onAudio(5, pcm);
    handlers.onAudio(6, pcm);
    expect(audio.mock.enqueuePlayback.mock.calls.map(([, generation]) => generation)).toEqual([
      2, 3, 6,
    ]);
  });

  it("shows speaking from events, and settles when playback runs dry without a stop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { relay, audio, patches, goLive } = setup();
    await goLive();
    relay.last().event({ type: "speaking", who: "assistant", speaking: true });
    expect(patches.at(-1)).toMatchObject({ phase: "speaking", live: { orb: "speaking" } });
    audio.emit("onPlayback", { state: "playing", generation: 1, playedMs: 0 });
    audio.emit("onPlayback", { state: "idle", generation: 1, playedMs: 400 });
    expect(relay.last().reports).toEqual([{ generation: 1, playedMs: 400 }]);
    expect(patches.at(-1)?.live?.orb).toBe("speaking");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(patches.at(-1)).toMatchObject({ phase: "listening", live: { orb: "listening" } });
  });

  it("reconnects once with resumeOf, closes the gate meanwhile and reopens it after ready", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { relay, audio, deps, host, patches, goLive } = setup({ thread: idle });
    vi.mocked(deps.startSession).mockResolvedValueOnce(started("session-1"));
    const starting = goLive();
    await vi.advanceTimersByTimeAsync(0);
    await starting;
    const first = relay.last();
    vi.mocked(deps.startSession).mockResolvedValueOnce(started("session-2"));

    first.handlers.onClose("closed");
    await vi.advanceTimersByTimeAsync(0);
    expect(lastMuted(audio)).toBe(true);
    expect(audio.mock.flush).toHaveBeenCalledWith(0);
    expect(patches.at(-1)?.live?.orb).toBe("connecting");
    expect(deps.startSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeOf: "session-1" }),
    );
    expect(relay.connections).toHaveLength(2);

    // The dead connection's late frames change nothing.
    first.event({ type: "caption", role: "assistant", itemId: "i", text: "late", final: false });
    relay.last().event({ type: "ready" });
    await vi.advanceTimersByTimeAsync(0);
    expect(lastMuted(audio)).toBe(false);
    expect(host.failed).not.toHaveBeenCalled();
    expect(relay.connections).toHaveLength(2);
  });

  it("resumes after a retryable end, then reports one failure when the retry fails", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { relay, deps, host, patches, goLive } = setup({ thread: idle });
    const starting = goLive();
    await vi.advanceTimersByTimeAsync(0);
    await starting;
    vi.mocked(deps.startSession).mockRejectedValue(new Error("offline"));

    relay.last().event({ type: "ended", reason: "provider_closed" });
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.startSession).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(deps.startSession).toHaveBeenCalledTimes(3);
    expect(host.failed).toHaveBeenCalledTimes(1);
    expect(host.failed).toHaveBeenCalledWith(FAILED);
    expect(patches.at(-1)).toMatchObject({ caption: FAILED, live: { orb: "muted" } });
    expect(host.ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.startSession).toHaveBeenCalledTimes(3);
  });

  it.each(["superseded", "hangup", "quota"] as const)(
    "does not resume after the server ended the call (%s)",
    async (reason) => {
      const { relay, deps, host, goLive } = setup();
      await goLive();
      relay.last().event({ type: "ended", reason });
      await flush();
      expect(host.ended).toHaveBeenCalledTimes(1);
      expect(deps.startSession).toHaveBeenCalledTimes(1);
    },
  );

  it("lets a goodbye finish playing before it ends the call", async () => {
    const { relay, audio, host, goLive } = setup();
    await goLive();
    audio.emit("onPlayback", { state: "playing", generation: 1, playedMs: 0 });
    relay.last().event({ type: "ended", reason: "farewell" });
    await flush();
    expect(host.ended).not.toHaveBeenCalled();
    audio.emit("onPlayback", { state: "idle", generation: 1, playedMs: 900 });
    await vi.waitFor(() => expect(host.ended).toHaveBeenCalledTimes(1));
  });

  it("falls back to the turn-based call when the microphone is denied, without starting the engine", async () => {
    const { audio, deps, start } = setup({ deps: { requestMic: vi.fn(async () => false) } });
    await expect(start()).rejects.toBeInstanceOf(LiveUnavailable);
    expect(audio.mock.start).not.toHaveBeenCalled();
    expect(deps.startSession).not.toHaveBeenCalled();
  });

  it.each([
    ["speaker", "speaker"],
    ["receiver", "receiver"],
  ] as const)("falls back when there is no echo cancellation on the %s", async (_name, route) => {
    const { audio, deps, start } = setup({ route: { echoCancellation: false, route } });
    await expect(start()).rejects.toBeInstanceOf(LiveUnavailable);
    expect(audio.mock.stop).toHaveBeenCalledTimes(1);
    expect(deps.startSession).not.toHaveBeenCalled();
  });

  it("falls back with the engine stopped when the server is unavailable or refuses", async () => {
    for (const startSession of [
      vi.fn(async (): Promise<LiveStartResult> => ({ available: false, reason: "off" })),
      vi.fn(async (): Promise<LiveStartResult> => {
        throw new Error("refused");
      }),
    ]) {
      const { audio, relay, start } = setup({ deps: { startSession } });
      await expect(start()).rejects.toBeInstanceOf(LiveUnavailable);
      expect(audio.mock.stop).toHaveBeenCalledTimes(1);
      expect(relay.connections).toEqual([]);
    }
  });

  it("falls back when the relay never reports ready", async () => {
    const { audio, relay, start } = setup({ deps: { readyTimeoutMs: 1 } });
    await expect(start()).rejects.toBeInstanceOf(LiveUnavailable);
    expect(audio.mock.stop).toHaveBeenCalledTimes(1);
    expect(relay.last().closed).toBe(true);
  });

  it("falls back when the relay drops before it was ready", async () => {
    const { audio, relay, start } = setup();
    const starting = start();
    await vi.waitFor(() => expect(relay.connections).toHaveLength(1));
    relay.last().handlers.onClose("error");
    await expect(starting).rejects.toBeInstanceOf(LiveUnavailable);
    expect(audio.mock.stop).toHaveBeenCalledTimes(1);
  });

  it("lets a consent refusal through before the engine starts", async () => {
    const { audio, start } = setup({
      deps: {
        ensureConsent: vi.fn(async () => {
          throw new AiConsentBlocked("refused");
        }),
      },
    });
    await expect(start()).rejects.toBeInstanceOf(AiConsentBlocked);
    expect(audio.mock.start).not.toHaveBeenCalled();
  });

  it("ends the session through the server on hang up and ignores everything after it", async () => {
    const { relay, audio, deps, host, patches, goLive } = setup();
    const handle = await goLive();
    const patched = patches.length;
    await handle.hangUp();
    await handle.hangUp();
    await handle.dispose();

    expect(deps.endSession).toHaveBeenCalledTimes(1);
    expect(deps.endSession).toHaveBeenCalledWith(
      expect.objectContaining({ botId: "bot-1", callId: "call-1", sessionId: "session-1" }),
    );
    expect(relay.last().closed).toBe(true);
    expect(audio.mock.stop).toHaveBeenCalledTimes(1);
    expect(audio.listenerCount("onMicPcm")).toBe(0);

    relay.last().event({ type: "caption", role: "assistant", itemId: "i", text: "x", final: true });
    relay.last().event({ type: "ended", reason: "farewell" });
    relay.last().handlers.onClose("closed");
    await flush();
    expect(patches).toHaveLength(patched);
    expect(host.ended).not.toHaveBeenCalled();
    expect(deps.startSession).toHaveBeenCalledTimes(1);
  });

  it("ends the call when the session changes under it", async () => {
    const { relay, audio, host, goLive } = setup();
    await goLive();
    session.generation = 2;
    relay
      .last()
      .event({ type: "caption", role: "assistant", itemId: "i", text: "x", final: false });
    expect(host.ended).toHaveBeenCalledTimes(1);
    expect(relay.last().closed).toBe(true);
    await vi.waitFor(() => expect(audio.mock.stop).toHaveBeenCalledTimes(1));
  });

  it("hangs up when the system interrupts the audio, the engine fails or the microphone goes", async () => {
    const { audio, host, goLive } = setup();
    await goLive();
    audio.emit("onInterruption", { state: "ended" });
    expect(host.hangUp).not.toHaveBeenCalled();
    audio.emit("onInterruption", { state: "began" });
    audio.emit("onError", { code: "capture", message: "revoked" });
    expect(host.hangUp).toHaveBeenCalledTimes(2);
  });

  it("silences the microphone while the bot plays when the call moved to a speaker without echo cancellation", async () => {
    const { relay, audio, goLive } = setup({
      route: { echoCancellation: false, route: "wired" },
      thread: idle,
    });
    await goLive();
    audio.emit("onMicPcm", mic(5));
    audio.emit("onRoute", { route: "speaker", echoCancellation: false });
    audio.emit("onPlayback", { state: "playing", generation: 1, playedMs: 0 });
    audio.emit("onMicPcm", mic(6));
    audio.emit("onPlayback", { state: "idle", generation: 1, playedMs: 300 });
    audio.emit("onMicPcm", mic(7));
    expect(relay.last().mic).toEqual([mic(5).pcm, new Uint8Array(960), mic(7).pcm]);
  });

  it("publishes levels while live and stops stopping work on request", async () => {
    const { audio, deps, host, goLive } = setup();
    const handle = await goLive();
    audio.emit("onLevel", { mic: 0.2, out: 0.7 });
    expect(currentLevels()).toEqual({ mic: 0.2, out: 0.7 });
    handle.stopWork();
    expect(deps.stopRuns).toHaveBeenCalledWith(host.botId);
  });

  it("marks the card stoppable only while the bot works", async () => {
    const { patches, goLive } = setup({ thread: idle });
    const handle = await goLive();
    handle.thread({ ...idle, run: { id: "run-1", status: "running" } });
    expect(patches.at(-1)).toMatchObject({
      phase: "thinking",
      live: { orb: "working", stoppable: true },
    });
    handle.thread(idle);
    expect(patches.at(-1)?.live).toEqual({ orb: "listening", stoppable: false });
  });
});
