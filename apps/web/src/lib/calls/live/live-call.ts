import type { LiveClientEvent, LiveEndReason, ThreadSnapshot } from "@rakazo/contracts";
import { liveEndRetryable } from "@rakazo/contracts";
import {
  abortableDelay,
  anySignal,
  deadlineSignal,
  liveThreadState,
  withAbort,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { RpcClient } from "../../query/rpc.js";
import { createSpaceRpc } from "../../query/rpc.js";
import type { CallState } from "../call-session.js";
import { ensureLiveVoiceConsent } from "../voice-consent.js";
import type { CallLevels } from "./call-levels.js";
import { setLevelSampler } from "./call-levels.js";
import { createLiveEventDriver, followLiveEvents } from "./live-events.js";
import type { LivePeer, LivePeerFactory } from "./live-peer.js";
import { createWebRtcPeerFactory } from "./live-peer.js";

/** How long the media path and the server's ready signal may take after the offer is answered. */
const CONNECT_MS = 10_000;
/** How long a lost connection waits for the server to say why before it is treated as dropped. */
const LOSS_GRACE_MS = 1_000;
const SILENT: CallLevels = { input: 0, output: 0 };

export interface LiveCallHost {
  /** False once the call ended or was replaced: late results are dropped. */
  isCurrent(): boolean;
  patch(patch: Partial<CallState>): void;
  /** The server finished the call. */
  ended(reason: LiveEndReason): void;
  /** Live cannot carry the call: continue it turn-based. */
  failed(): void;
}

export interface LiveCallParams {
  botId: string;
  callId: string;
  spaceId: string | null;
  language?: string;
  /** Label of the unused data channel the offer carries, as the server sent it. */
  dataChannelLabel?: string;
  /** Aborts when the call is hung up while it is still connecting. */
  signal: AbortSignal;
}

export interface LiveCallHandle {
  /** The current session: it changes when the call resumes after a drop. */
  readonly sessionId: string;
  /** Pickup is done: unmute the remote audio and open the mic gate. */
  open(muted: boolean): void;
  setMuted(muted: boolean): void;
  /** Secret hold, work and asks on screen. */
  onThread(thread: ThreadSnapshot | null): void;
  expectFarewell(): void;
  /** Local teardown only. */
  close(): void;
}

export type LiveRpc = Pick<RpcClient["voice"]["live"], "start" | "events" | "end">;

export interface LiveCallDeps {
  peers: LivePeerFactory;
  rpc: LiveRpc;
  consent(spaceId: string | null, signal: AbortSignal): Promise<void>;
}

interface Session {
  peer: LivePeer;
  sessionId: string;
  events: AbortController;
}

class LiveUnavailableError extends Error {
  constructor() {
    super("Live voice is not available.");
  }
}

function defaultDeps(spaceId: string | null): LiveCallDeps {
  return {
    peers: createWebRtcPeerFactory(),
    rpc: createSpaceRpc(spaceId).voice.live,
    consent: ensureLiveVoiceConsent,
  };
}

/**
 * Connects a live call. It resolves once the media path is up and the server said it is ready, with
 * the microphone gate shut until `open`. Any failure before that calls `host.failed()` and rejects.
 */
export async function connectLiveCall(
  host: LiveCallHost,
  params: LiveCallParams,
  deps: LiveCallDeps = defaultDeps(params.spaceId),
): Promise<LiveCallHandle> {
  const { botId, callId } = params;
  const lifetime = new AbortController();
  const signal = anySignal([params.signal, lifetime.signal]);
  const driver = createLiveEventDriver((patch) => {
    if (!stale()) host.patch(patch);
  });
  let session: Session | null = null;
  let muted = false;
  let secretHold = false;
  let opened = false;
  let farewell = false;
  let resumed = false;
  let failedOnce = false;
  let closed = false;
  let loss: AbortController | null = null;

  const stale = () => closed || signal.aborted || !host.isCurrent();
  const assertCurrent = () => {
    if (stale()) throw new DOMException("The call is over.", "AbortError");
  };
  /** The gate is shut until pickup, while muted, and while a secret is being asked for. */
  const applyGate = () => session?.peer.setMicEnabled(opened && !(muted || secretHold));

  function teardown() {
    if (closed) return;
    closed = true;
    loss?.abort();
    lifetime.abort();
    session?.events.abort();
    session?.peer.close();
    setLevelSampler(null);
  }

  function fail() {
    if (failedOnce || stale()) return;
    failedOnce = true;
    teardown();
    host.failed();
  }

  /** The call goes on without this session: close it on the server without hanging the call up. */
  function abandon(sessionId: string) {
    void bestEffort(
      "abandon live session",
      deps.rpc.end({ botId, callId, sessionId, abandon: true }),
    );
  }

  function onEnded(reason: LiveEndReason) {
    if (stale()) return;
    loss?.abort();
    loss = null;
    if (!farewell && liveEndRetryable(reason)) void resume();
    else host.ended(reason);
  }

  function watch(next: Session) {
    next.peer.onLost(() => void onLost(next));
  }

  /** The connection dropped: give the server a moment to say why before resuming. */
  async function onLost(lost: Session) {
    if (stale() || session !== lost) return;
    const waiting = new AbortController();
    loss = waiting;
    await abortableDelay(LOSS_GRACE_MS, waiting.signal);
    if (waiting.signal.aborted) return;
    loss = null;
    if (farewell) host.ended("farewell");
    else void resume();
  }

  /** One resume per call; a second drop continues the call turn-based. */
  async function resume() {
    const previous = session;
    if (stale() || !previous) return;
    if (resumed) {
      abandon(previous.sessionId);
      fail();
      return;
    }
    resumed = true;
    host.patch({ live: "connecting" });
    previous.events.abort();
    previous.peer.close();
    try {
      const next = await establish(previous.sessionId);
      watch(next);
      applyGate();
      next.peer.setPlayback(opened);
      host.patch({ live: "live" });
    } catch {
      // A failed resume (or one the call outlived) is handled by `fail`, which skips a stale call.
      fail();
    }
  }

  async function establish(resumeOf?: string): Promise<Session> {
    let startedSessionId: string | undefined;
    let events: AbortController | undefined;
    let next: Session | undefined;
    let settle: AbortSignal = signal;
    let signalReady: (outcome: "ready" | "ended") => void = () => undefined;
    const ready = new Promise<"ready" | "ended">((resolve) => {
      signalReady = resolve;
    });
    try {
      const peer = await deps.peers.open({
        signal,
        dataChannelLabel: params.dataChannelLabel,
        exchange: async (offerSdp) => {
          const started = await deps.rpc.start(
            {
              botId,
              callId,
              transports: ["webrtc"],
              offerSdp,
              ...(params.language ? { language: params.language } : {}),
              ...(resumeOf ? { resumeOf } : {}),
            },
            { signal },
          );
          if (!started.available || started.transport.type !== "webrtc") {
            throw new LiveUnavailableError();
          }
          startedSessionId = started.sessionId;
          settle = deadlineSignal(CONNECT_MS, signal);
          // Subscribed as soon as the session exists, so its ready signal is never missed.
          const own = new AbortController();
          events = own;
          const sessionId = started.sessionId;
          let isReady = false;
          void followLiveEvents(
            (stream) => deps.rpc.events({ sessionId }, { signal: stream }),
            (event: LiveClientEvent) => {
              if (event.type === "ready") {
                isReady = true;
                signalReady("ready");
              } else if (event.type === "ended") {
                if (isReady) onEnded(event.reason);
                else signalReady("ended");
              } else driver.apply(event);
            },
            anySignal([signal, own.signal]),
          );
          return started.transport.answerSdp;
        },
      });
      next = { peer, sessionId: startedSessionId ?? "", events: events ?? new AbortController() };
      session = next;
      assertCurrent();
      if ((await withAbort(ready, settle)) === "ended") {
        throw new Error("The live call ended before it was ready.");
      }
      assertCurrent();
      return next;
    } catch (error) {
      events?.abort();
      next?.peer.close();
      if (session === next) session = null;
      // A session that will not carry the call must not keep running on the server.
      if (startedSessionId) {
        if (!stale()) abandon(startedSessionId);
        else {
          void bestEffort(
            "end aborted live session",
            deps.rpc.end({ botId, callId, sessionId: startedSessionId }),
          );
        }
      }
      throw error;
    }
  }

  try {
    await deps.consent(params.spaceId, signal);
    assertCurrent();
    watch(await establish());
  } catch (error) {
    const over = stale();
    teardown();
    if (!over) host.failed();
    throw error;
  }

  return {
    get sessionId() {
      return session?.sessionId ?? "";
    },
    open(initiallyMuted) {
      muted = initiallyMuted;
      opened = true;
      session?.peer.setPlayback(true);
      applyGate();
      setLevelSampler(() => session?.peer.levels() ?? SILENT);
      driver.activate();
    },
    setMuted(next) {
      muted = next;
      applyGate();
    },
    onThread(thread) {
      const state = liveThreadState(thread);
      secretHold = state.secretPending;
      applyGate();
      driver.setThread(state);
    },
    expectFarewell() {
      farewell = true;
    },
    close: teardown,
  };
}
