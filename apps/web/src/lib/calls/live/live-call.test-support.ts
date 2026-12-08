import type { LiveClientEvent, ThreadSnapshot } from "@rakazo/contracts";
import type { Deferred } from "@rakazo/core/test-async";
import { deferred } from "@rakazo/core/test-async";
import { vi } from "vitest";
import type { CallState } from "../call-session";
import type { CallLevels } from "./call-levels";
import type { LiveCallHost, LiveRpc } from "./live-call";
import type { LivePeer, LivePeerFactory } from "./live-peer";

/** A peer the test drives: it records the gate and playback, and drops when told to. */
export class FakeLivePeer implements LivePeer {
  micEnabled = false;
  micHistory: boolean[] = [];
  playback = false;
  closed = false;
  level: CallLevels = { input: 0, output: 0 };
  private lost: (() => void) | undefined;

  setMicEnabled(on: boolean) {
    this.micEnabled = on;
    this.micHistory.push(on);
  }
  setPlayback(on: boolean) {
    this.playback = on;
  }
  levels() {
    return this.level;
  }
  onLost(callback: () => void) {
    this.lost = callback;
  }
  close() {
    this.closed = true;
  }
  /** The connection failed. */
  drop() {
    this.lost?.();
  }
}

/** Opens fake peers the way the real factory does: trade the offer for an answer, then connect. */
export class FakeLivePeerFactory implements LivePeerFactory {
  peers: FakeLivePeer[] = [];
  opens: { offerSdp: string; dataChannelLabel?: string }[] = [];
  /** Hold the next open until this settles. */
  gate: Deferred | undefined;
  /** Fail the next open once the server has answered, as a media path that never connects does. */
  failAfterExchange: Error | undefined;

  async open(input: Parameters<LivePeerFactory["open"]>[0]) {
    await this.gate?.promise;
    input.signal.throwIfAborted();
    const offerSdp = `v=0 offer ${this.opens.length + 1}`;
    this.opens.push({ offerSdp, dataChannelLabel: input.dataChannelLabel });
    await input.exchange(offerSdp);
    if (this.failAfterExchange) throw this.failAfterExchange;
    const peer = new FakeLivePeer();
    this.peers.push(peer);
    return peer;
  }
}

export interface FakeEventStream {
  iterable: AsyncIterable<LiveClientEvent>;
  push(event: LiveClientEvent): void;
  end(): void;
}

/** An event stream the test pushes into; it ends when its signal aborts. */
export function fakeEventStream(signal?: AbortSignal): FakeEventStream {
  const queue: LiveClientEvent[] = [];
  let waiting: Deferred<IteratorResult<LiveClientEvent>> | null = null;
  let done = false;
  const end = () => {
    done = true;
    waiting?.resolve({ value: undefined, done: true });
    waiting = null;
  };
  signal?.addEventListener("abort", end, { once: true });
  return {
    iterable: {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const next = queue.shift();
          if (next) return { value: next, done: false };
          if (done) return { value: undefined, done: true };
          waiting = deferred<IteratorResult<LiveClientEvent>>();
          return waiting.promise;
        },
      }),
    },
    push(event) {
      const reader = waiting;
      if (!reader) {
        queue.push(event);
        return;
      }
      waiting = null;
      reader.resolve({ value: event, done: false });
    },
    end,
  };
}

/** The three live procedures; every `start` opens a numbered session and every `events` a new stream. */
export function fakeLiveRpc() {
  const streams: FakeEventStream[] = [];
  let sessions = 0;
  const start = vi.fn(async (_input: unknown, _options?: unknown) => ({
    available: true as const,
    sessionId: `session-${++sessions}`,
    maxSeconds: 600,
    transport: { type: "webrtc" as const, answerSdp: "v=0 answer" },
  }));
  const events = vi.fn(async (_input: unknown, options?: { signal?: AbortSignal }) => {
    const stream = fakeEventStream(options?.signal);
    streams.push(stream);
    return stream.iterable;
  });
  const end = vi.fn(async (_input: unknown) => ({ ok: true as const }));
  return {
    rpc: { start, events, end } as unknown as LiveRpc,
    start,
    events,
    end,
    streams,
    /** The stream of the session started last. */
    latest: () => streams[streams.length - 1],
  };
}

/** A host that records what the call asked of the page. */
export function fakeLiveHost() {
  let current = true;
  const patches: Partial<CallState>[] = [];
  const host: LiveCallHost = {
    isCurrent: () => current,
    patch: vi.fn((patch) => void patches.push(patch)),
    ended: vi.fn(),
    failed: vi.fn(),
  };
  return {
    host,
    patches,
    /** What the card shows now: every patch applied in order. */
    shown: () => Object.assign({}, ...patches) as Partial<CallState>,
    expire: () => {
      current = false;
    },
  };
}

type Snapshot = ThreadSnapshot;
/** A thread whose run waits for the caller and asks for a code. */
export const secretThread = {
  run: { id: "run-1", status: "waiting_input" },
  activeRuns: [{ id: "run-1", status: "waiting_input" }],
  messages: [
    {
      id: "ask-1",
      runId: "run-1",
      blocks: [{ kind: "ask", status: "pending", input: "secret" }],
    },
  ],
} as unknown as Snapshot;

export const approvalThread = {
  run: { id: "run-1", status: "waiting_input" },
  activeRuns: [{ id: "run-1", status: "waiting_input" }],
  messages: [
    {
      id: "ask-1",
      runId: "run-1",
      blocks: [
        {
          kind: "ask",
          status: "pending",
          approvalEffectId: "effect-1",
          actions: [
            { id: "allow", label: "Allow" },
            { id: "deny", label: "Deny" },
          ],
        },
      ],
    },
  ],
} as unknown as Snapshot;

export const workingThread = {
  run: { id: "run-1", status: "running" },
  activeRuns: [{ id: "run-1", status: "running" }],
  messages: [],
} as unknown as Snapshot;

export const idleThread = { run: null, messages: [] } as unknown as Snapshot;
