import { t } from "@lingui/core/macro";
import type {
  LiveClientEvent,
  LiveEndReason,
  LiveStartInput,
  LiveStartResult,
} from "@rakazo/contracts";
import { liveEndRetryable } from "@rakazo/contracts";
import type { LiveCaptions, LiveWork } from "@rakazo/core";
import {
  AiConsentBlocked,
  abortableDelay,
  anySignal,
  createLiveCaptions,
  deadlineSignal,
  liveOrbState,
  liveThreadState,
  retry,
  withAbort,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { currentSessionGeneration } from "../../api/session";
import type { LiveCallHandle, LiveCallHost } from "../call-session";
import { publishLevels, resetLevels } from "./live-levels";
import type { connectRelay, RelayConnection } from "./live-relay";
import type { VoiceRoute, VoiceStreamPort } from "./voice-stream";

/** The call cannot go live here: it carries on as the turn-based call. */
export class LiveUnavailable extends Error {
  constructor(reason: string, options?: { cause?: unknown }) {
    super(reason, options);
    this.name = "LiveUnavailable";
  }
}

/** Everything the live call touches outside this file, so the sequence is testable. */
export type LiveDeps = {
  stream: VoiceStreamPort;
  /** The server the call runs on; the relay must live on its origin. */
  apiBase: string;
  connect: typeof connectRelay;
  startSession(input: LiveStartInput): Promise<LiveStartResult>;
  endSession(input: {
    botId: string;
    callId: string;
    sessionId: string;
    durationSeconds?: number;
  }): Promise<void>;
  requestMic(): Promise<boolean>;
  /** Throws AiConsentBlocked when sharing the live voice is refused. */
  ensureConsent(): Promise<void>;
  /** Stops the work the bot is doing for this call. */
  stopRuns(botId: string): Promise<void>;
  /** The recognition language tag, or undefined when the call detects it. */
  language(): Promise<string | undefined>;
  captions?: () => LiveCaptions;
  readyTimeoutMs?: number;
};

const CHUNK_MS = 20;
const PREBUFFER_MS = 60;
const READY_TIMEOUT_MS = 10_000;
/** Resumes one call may spend before it stays dropped. */
const MAX_RESUMES = 3;
/** How long a farewell may keep playing after the server ended the call. */
const DRAIN_MS = 4_000;
/** How long the orb keeps speaking after playback ran dry without a speaking event. */
const SPEAKING_GRACE_MS = 1_500;

type Latch = { wait: Promise<void>; open(): void; fail(error: unknown): void };

function latch(): Latch {
  let open!: () => void;
  let fail!: (error: unknown) => void;
  const wait = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  // A failure nobody waits for any more (the attempt timed out) is not unhandled.
  void bestEffort("live ready wait", wait);
  return { wait, open, fail };
}

const needsEchoCancellation = (route: VoiceRoute) => route === "speaker" || route === "receiver";

/**
 * The live call as a starter `startCall` runs after the call connects. It resolves with a handle
 * once the provider is ready, and rejects with LiveUnavailable (the turn-based call takes over,
 * with the audio engine already stopped) or AiConsentBlocked.
 */
export function createLiveCallStarter(input: {
  deps: LiveDeps;
  /** The session the call began in; a sign-out or account switch ends the call. */
  session: number;
}): (host: LiveCallHost) => Promise<LiveCallHandle> {
  return (host) => runLiveCall(input.deps, input.session, host);
}

async function runLiveCall(
  deps: LiveDeps,
  session: number,
  host: LiveCallHost,
): Promise<LiveCallHandle> {
  const { stream } = deps;
  const captions = (deps.captions ?? createLiveCaptions)();
  const removers: Array<() => void> = [];
  const idleWaiters = new Set<() => void>();
  let relay: RelayConnection | null = null;
  let handshake: Latch | null = null;
  let sessionId: string | null = null;
  let engineStarted = false;
  let stopping: Promise<void> | null = null;
  /** Counts connections: a frame from an older one is ignored. */
  let epoch = 0;
  let done = false;
  let hungUp = false;
  let resuming = false;
  let resumes = 0;
  let dimmed = false;
  let ready = false;
  let readyAt = 0;
  let firstSnapshot = false;
  let work: LiveWork = "idle";
  let secretPending = false;
  let approvalPending = false;
  let userMuted = false;
  let serverSpeaking = false;
  let playing = false;
  let speakingSeq = 0;
  let floor = 0;
  let echoCancellation = true;
  let route: VoiceRoute = "other";
  let micOpen = false;
  let notice: string | undefined;
  let shownExchanges: unknown;

  const live = () => !done && !host.signal.aborted;

  /** False once the call or this connection is over; a changed session also ends the call. */
  function guard(connection?: number): boolean {
    if (!live()) return false;
    if (currentSessionGeneration() !== session) {
      closeLocal();
      host.ended();
      return false;
    }
    return connection === undefined || connection === epoch;
  }

  function stopEngine(): Promise<void> {
    if (!engineStarted) return Promise.resolve();
    stopping ??= bestEffort("stop the live audio engine", stream.stop()).then(() => undefined);
    return stopping;
  }

  function closeLocal(): void {
    if (done) return;
    done = true;
    for (const remove of removers.splice(0)) remove();
    relay?.close();
    relay = null;
    handshake?.fail(new LiveUnavailable("ended"));
    for (const wake of idleWaiters) wake();
    resetLevels();
    void stopEngine();
  }

  function patch(): void {
    if (!live()) return;
    const speaking = playing || serverSpeaking;
    const orb = dimmed
      ? "muted"
      : liveOrbState({
          phase: ready && !resuming ? "live" : "connecting",
          assistantSpeaking: speaking,
          work,
          muted: userMuted,
        });
    const spoken = captions.state();
    const exchangesChanged = spoken.exchanges !== shownExchanges;
    shownExchanges = spoken.exchanges;
    // What the caller must act on, or know, replaces the speech tail while it holds.
    const instruction = secretPending
      ? t`Hang up, then enter the code on screen.`
      : approvalPending
        ? t`Approve or deny it on screen.`
        : notice;
    host.patch({
      phase: speaking ? "speaking" : work === "idle" ? "listening" : "thinking",
      caption: instruction ?? spoken.caption,
      heard: instruction ? "" : spoken.heard,
      ...(exchangesChanged ? { exchanges: [...spoken.exchanges] } : {}),
      live: { orb, stoppable: work === "working" },
    });
  }

  /** The microphone reaches the provider only when the call can hear safely. */
  function applyGate(): void {
    const open = ready && !resuming && firstSnapshot && !secretPending && !userMuted;
    if (open === micOpen || done) return;
    micOpen = open;
    stream.setMicMuted(!open);
    relay?.mute(!open);
  }

  /** Without echo cancellation on a speaker, the mic hears the bot: silence it while it plays. */
  const echoGuarded = () => !echoCancellation && needsEchoCancellation(route) && playing;

  function onEvent(connection: number, event: LiveClientEvent): void {
    if (!guard(connection)) return;
    switch (event.type) {
      case "ready":
        if (!ready) {
          ready = true;
          readyAt = Date.now();
          handshake?.open();
          const snapshot = host.thread();
          if (snapshot) onThread(snapshot);
          applyGate();
        }
        break;
      case "ended":
        void onEnded(connection, event.reason);
        return;
      case "notice":
        notice =
          event.code === "rate_limited"
            ? t`Too many attempts. Try again in a few minutes.`
            : t`Something went wrong. Try again.`;
        break;
      case "speaking":
        if (event.who === "assistant") serverSpeaking = event.speaking;
        captions.apply(event);
        break;
      case "interrupted":
        serverSpeaking = false;
        captions.apply(event);
        break;
      case "caption":
        notice = undefined;
        captions.apply(event);
        break;
    }
    patch();
  }

  async function onEnded(connection: number, reason: LiveEndReason) {
    if (!ready) {
      handshake?.fail(new LiveUnavailable(reason));
      return;
    }
    if (liveEndRetryable(reason)) {
      void resume(connection);
      return;
    }
    // A goodbye still playing finishes before the call closes.
    if (reason === "farewell" && playing) {
      const heard = new AbortController();
      idleWaiters.add(() => heard.abort());
      await abortableDelay(DRAIN_MS, anySignal([host.signal, heard.signal]));
    }
    if (live()) host.ended();
  }

  function onClose(connection: number): void {
    if (!guard(connection)) return;
    if (!ready) handshake?.fail(new LiveUnavailable("closed"));
    else void resume(connection);
  }

  function onFlush(connection: number, frame: { generation: number; itemId: string }): void {
    if (!guard(connection)) return;
    floor = Math.max(floor, frame.generation);
    const playedMs = stream.flush(frame.generation);
    serverSpeaking = false;
    relay?.playbackReport(frame.generation, playedMs);
    patch();
  }

  function onAudio(connection: number, generation: number, pcm: Uint8Array): void {
    if (!guard(connection) || generation < floor) return;
    floor = generation;
    stream.enqueuePlayback(pcm, generation);
  }

  function onPlayback(state: { state: "playing" | "idle"; generation: number; playedMs: number }) {
    if (!guard()) return;
    speakingSeq += 1;
    playing = state.state === "playing";
    if (playing) {
      patch();
      return;
    }
    relay?.playbackReport(state.generation, state.playedMs);
    for (const wake of idleWaiters) wake();
    idleWaiters.clear();
    if (serverSpeaking) void settleSpeaking();
    patch();
  }

  /** A speaking event that never gets its stop must not hold the orb on speaking. */
  async function settleSpeaking(): Promise<void> {
    const token = speakingSeq;
    await abortableDelay(SPEAKING_GRACE_MS, host.signal);
    if (token !== speakingSeq || !live()) return;
    serverSpeaking = false;
    patch();
  }

  function onThread(snapshot: Parameters<LiveCallHandle["thread"]>[0]): void {
    if (!live()) return;
    const state = liveThreadState(snapshot);
    firstSnapshot = true;
    work = state.work;
    secretPending = state.secretPending;
    approvalPending = state.approvalPending;
    applyGate();
    patch();
  }

  /** One start and relay connection, resolved once the provider is ready. */
  async function connectOnce(resumeOf?: string): Promise<void> {
    const language = await deps.language();
    const started = await deps.startSession({
      botId: host.botId,
      callId: host.callId,
      transports: ["websocket"],
      ...(language ? { language } : {}),
      ...(resumeOf ? { resumeOf } : {}),
    });
    if (!started.available) throw new LiveUnavailable(started.reason);
    if (started.transport.type !== "websocket") throw new LiveUnavailable("transport");
    if (!live()) throw new LiveUnavailable("ended");
    const connection = ++epoch;
    const attempt = latch();
    handshake = attempt;
    let opened: RelayConnection;
    try {
      opened = deps.connect(
        {
          path: started.transport.path,
          ticket: started.transport.ticket,
          apiBase: deps.apiBase,
          signal: host.signal,
        },
        {
          onEvent: (event) => onEvent(connection, event),
          onFlush: (frame) => onFlush(connection, frame),
          onAudio: (generation, pcm) => onAudio(connection, generation, pcm),
          onClose: () => onClose(connection),
        },
      );
    } catch (cause) {
      throw new LiveUnavailable("relay", { cause });
    }
    relay = opened;
    sessionId = started.sessionId;
    try {
      await withAbort(
        attempt.wait,
        deadlineSignal(deps.readyTimeoutMs ?? READY_TIMEOUT_MS, host.signal),
      );
    } catch (error) {
      opened.close();
      if (relay === opened) relay = null;
      throw error;
    }
  }

  /** The connection dropped without a final word: reconnect once, then give up on the audio. */
  async function resume(connection: number): Promise<void> {
    if (!guard(connection) || resuming) return;
    resuming = true;
    epoch += 1;
    relay?.close();
    relay = null;
    ready = false;
    playing = false;
    serverSpeaking = false;
    floor = 0;
    stream.flush(0);
    applyGate();
    patch();
    try {
      if (resumes >= MAX_RESUMES) throw new LiveUnavailable("resumes");
      resumes += 1;
      const previous = sessionId ?? undefined;
      await retry(() => connectOnce(previous), {
        attempts: 2,
        delayMs: 500,
        signal: host.signal,
      });
      resuming = false;
      applyGate();
      patch();
    } catch {
      resuming = false;
      if (!live()) return;
      dimmed = true;
      notice = t`Something went wrong. Try again.`;
      patch();
      host.failed(notice);
    }
  }

  function listenToStream(): void {
    removers.push(
      stream.on("onMicPcm", ({ pcm }) => {
        if (done || !micOpen) return;
        relay?.sendMic(echoGuarded() ? new Uint8Array(pcm.byteLength) : pcm);
      }),
      stream.on("onLevel", (levels) => {
        if (live()) publishLevels(levels);
      }),
      stream.on("onPlayback", onPlayback),
      stream.on("onRoute", (next) => {
        route = next.route;
        echoCancellation = next.echoCancellation;
      }),
      // A system call or alarm took the audio, or the engine or microphone failed: hang up.
      stream.on("onInterruption", ({ state }) => {
        if (state === "began" && guard()) host.hangUp();
      }),
      stream.on("onError", () => {
        if (guard()) host.hangUp();
      }),
    );
  }

  try {
    if (!(await deps.requestMic())) throw new LiveUnavailable("microphone");
    if (!live()) throw new LiveUnavailable("ended");
    await deps.ensureConsent();
    if (!live()) throw new LiveUnavailable("ended");
    // The engine starts before any provider session exists, so a failure here costs nothing.
    engineStarted = true;
    let started: Awaited<ReturnType<VoiceStreamPort["start"]>>;
    try {
      started = await stream.start({ chunkMs: CHUNK_MS, prebufferMs: PREBUFFER_MS });
    } catch (cause) {
      throw new LiveUnavailable("engine", { cause });
    }
    stream.setMicMuted(true);
    echoCancellation = started.echoCancellation;
    route = started.route;
    if (!echoCancellation && needsEchoCancellation(route)) throw new LiveUnavailable("echo");
    if (!live()) throw new LiveUnavailable("ended");
    listenToStream();
    await connectOnce();
  } catch (error) {
    closeLocal();
    await stopEngine();
    if (error instanceof LiveUnavailable || error instanceof AiConsentBlocked) throw error;
    throw new LiveUnavailable("start", { cause: error });
  }

  return {
    setMuted(muted) {
      userMuted = muted;
      applyGate();
      patch();
    },
    stopWork() {
      if (live()) void bestEffort("stop the live call's work", deps.stopRuns(host.botId));
    },
    thread: onThread,
    async hangUp() {
      if (hungUp) return;
      hungUp = true;
      const id = sessionId;
      const durationSeconds = readyAt ? Math.round((Date.now() - readyAt) / 1000) : undefined;
      closeLocal();
      if (!id) return;
      await deps.endSession({
        botId: host.botId,
        callId: host.callId,
        sessionId: id,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
      });
    },
    async dispose() {
      closeLocal();
      await stopEngine();
    },
  };
}
