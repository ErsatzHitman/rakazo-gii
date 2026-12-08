import type { LiveSession } from "@rakazo/adapter-kit";
import type { Actor, ThreadSnapshot } from "@rakazo/contracts";
import type { LiveThreadState, VoiceUpdate } from "@rakazo/core";
import {
  createVoiceUpdateLedger,
  isThreadSnapshotEvent,
  liveThreadState,
  NarrationQueue,
  reduceThreadSnapshot,
  retry,
  voiceUpdates,
  WakeLatch,
} from "@rakazo/core";
import { runAsTenant } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { RouterDeps } from "../../router.js";
import { threadSnapshot } from "../../threads/thread-snapshot.js";
import type { BotThreadTarget } from "./live-delegate-router.js";
import { LIVE_FOLLOW_MAX_FAILURES, LIVE_FOLLOW_RETRY_DELAYS_MS } from "./live-limits.js";

/** Nothing is pending and nothing is due; every change that matters wakes the loop sooner. */
const SPEAK_IDLE_WAIT_MS = 30_000;

export interface NarrationPumpOptions {
  deps: RouterDeps;
  actor: Actor;
  target: BotThreadTarget;
  callId: string;
  session: Pick<LiveSession, "send">;
  signal: AbortSignal;
  now?: () => number;
  /** The voice model was just told something the person did not say. */
  onInjected(): void;
  /** The bot hung up this call from its own run: its farewell was just said, and the call may close. */
  onFarewell(): void;
  /** What the thread asks of the call changed. Also called once for the thread as the call found it. */
  onState(state: LiveThreadState): void;
  snapshot?: typeof threadSnapshot;
}

/**
 * Tells the voice model what its delegated work is doing. It follows the call's thread, reduces
 * each event into the snapshot, and lets core decide what is new: every update goes to the model
 * as silent context, and the ones worth saying wait in the queue for a gap in the talk. What the
 * assistant wrote is treated as untrusted text: it only ever reaches the model as a quoted item.
 */
export class NarrationPump {
  private readonly queue: NarrationQueue;
  private readonly ledger = createVoiceUpdateLedger();
  private readonly wake = new WakeLatch();
  private current: ThreadSnapshot | null = null;
  private cursor = -1;
  private sinceSeq = -1;
  private state: LiveThreadState = { work: "idle", secretPending: false, approvalPending: false };

  constructor(private readonly options: NarrationPumpOptions) {
    this.queue = new NarrationQueue(options.now ? { now: options.now } : undefined);
  }

  setSpeech(speech: { user: boolean; assistant: boolean }): void {
    this.queue.setSpeech(speech);
    this.wake.wake();
  }

  /** The person talked over the assistant: pending status goes, an unspoken result stays. */
  hush(): void {
    this.queue.hush();
  }

  noteDelegateAck(): void {
    this.queue.noteDelegateAck();
    this.wake.wake();
  }

  /** Runs until the signal aborts. Rejects when the thread cannot be followed. */
  async run(): Promise<void> {
    await Promise.all([this.follow(), this.speak()]);
  }

  private async follow(): Promise<void> {
    const { signal } = this.options;
    while (!signal.aborted) {
      // A pass that handled events starts a new budget: only failures in a row count.
      await retry(() => this.followOnce(), {
        attempts: LIVE_FOLLOW_MAX_FAILURES,
        delayMs: LIVE_FOLLOW_RETRY_DELAYS_MS,
        retryable: () => !signal.aborted,
        signal,
      });
    }
  }

  /** Follows the thread from the last cursor. Throws when the pass handled nothing and did not end by abort. */
  private async followOnce(): Promise<void> {
    const { deps, actor, target, signal } = this.options;
    let handled = 0;
    try {
      await runAsTenant(actor, async () => {
        if (!this.current) {
          const read = this.options.snapshot ?? threadSnapshot;
          const snapshot = await read(deps, target, actor.userId);
          this.cursor = snapshot.cursor;
          this.current = snapshot;
          this.sinceSeq = highestSeq(snapshot);
          await this.observe(null, snapshot);
        }
        for await (const event of deps.events.follow(target.threadId, this.cursor, signal)) {
          handled += 1;
          this.cursor = Math.max(this.cursor, event.seq);
          if (event.type === "thread.call.ended") {
            await this.hangUp(event.payload);
            continue;
          }
          if (!isThreadSnapshotEvent(event) || !this.current) continue;
          const next: ThreadSnapshot | null = reduceThreadSnapshot(this.current, event);
          if (!next || next === this.current) continue;
          const previous = this.current;
          this.current = next;
          await this.observe(previous, next);
        }
      });
    } catch (error) {
      if (signal.aborted) return;
      if (handled === 0) throw error;
      getLogger().warn("voice.live.follow_restarted", {
        "call.id": this.options.callId,
        events: handled,
      });
      return;
    }
    if (!signal.aborted && handled === 0) throw new Error("The thread stream ended.");
  }

  private async observe(previous: ThreadSnapshot | null, next: ThreadSnapshot): Promise<void> {
    const state = liveThreadState(next);
    const before = this.state;
    this.state = state;
    if (previous === null || state.work !== before.work) {
      this.queue.setRunWorking(state.work === "working");
    }
    if (
      previous === null ||
      state.work !== before.work ||
      state.secretPending !== before.secretPending ||
      state.approvalPending !== before.approvalPending
    ) {
      this.options.onState(state);
    }
    // A code is being asked for on screen: the model hears only the static line that says so, and
    // everything else waits unrecorded in the ledger until the code is done.
    const held = state.secretPending;
    const updates = voiceUpdates(previous, next, {
      callId: this.options.callId,
      sinceSeq: this.sinceSeq,
      ledger: held ? { has: (key) => this.ledger.has(key), add: () => {} } : this.ledger,
    }).filter((update) => !held || update.kind === "screen");
    if (held) for (const update of updates) this.ledger.add(update.key);
    for (const update of updates) {
      await this.inject({ type: "task.progress", text: update.text });
      if (update.speak) this.queue.offer(update);
    }
    if (updates.length > 0) this.wake.wake();
  }

  private async speak(): Promise<void> {
    const { signal } = this.options;
    while (!signal.aborted) {
      const update = this.queue.take();
      if (update) {
        await this.say(update);
        continue;
      }
      const due = this.queue.nextDueInMs();
      await this.wake.wait(due === undefined ? SPEAK_IDLE_WAIT_MS : Math.max(1, due), signal);
    }
  }

  private async say(update: VoiceUpdate): Promise<void> {
    await this.inject({
      type: "task.say",
      kind: update.kind,
      text: update.text,
    });
  }

  /** The bot ended the call from its run: the model says the goodbye, then the call closes after it. */
  private async hangUp(payload: Record<string, unknown>): Promise<void> {
    if (payload.callId !== this.options.callId) return;
    const farewell = typeof payload.farewell === "string" ? payload.farewell.trim() : "";
    if (farewell) await this.inject({ type: "task.say", kind: "result", text: farewell });
    this.options.onFarewell();
  }

  private async inject(command: Parameters<LiveSession["send"]>[0]): Promise<void> {
    if (this.options.signal.aborted) return;
    await bestEffort("tell the live voice model", this.options.session.send(command));
    this.options.onInjected();
  }
}

function highestSeq(snapshot: ThreadSnapshot): number {
  return snapshot.messages.reduce((highest, message) => Math.max(highest, message.seq), -1);
}
