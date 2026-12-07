import { textDigest } from "../call-nonce.js";
import type { VoiceUpdate } from "./voice-updates.js";
import { NARRATION_PRIORITY } from "./voice-updates.js";

/** An urgent update waits this long for a gap in the talk, then goes anyway. */
export const NARRATION_URGENT_WAIT_MS = 3000;
/** The first status comes this long after the voice model's own "on it". */
export const NARRATION_FIRST_STATUS_MS = 8000;
/** Statuses are at least this far apart. */
export const NARRATION_STATUS_SPACING_MS = 10_000;
/** The rest of a run's statuses stay silent context. */
export const NARRATION_MAX_STATUSES_PER_RUN = 3;

type Entry = { update: VoiceUpdate; offeredAt: number; order: number };

/**
 * What a call says aloud, and when. One speaking slot: a spoken item waits while the user or the
 * assistant talks. Failures, asks and screen requests wait at most three seconds for a gap. A
 * result is never dropped. Status lines are chatter: one pending at a time (the latest), spaced
 * out, capped per run, and dropped as soon as anything more useful arrives. Time comes from the
 * injected clock and nothing here sleeps: `nextDueInMs` tells the caller when to look again.
 */
export class NarrationQueue {
  private readonly now: () => number;
  private speech = { user: false, assistant: false };
  private working = true;
  private ackAt: number | undefined;
  private lastStatusAt: number | undefined;
  private readonly statuses = new Map<string, { count: number; digest: string }>();
  private readonly seen = new Set<string>();
  private items: Entry[] = [];
  private status: Entry | undefined;
  private order = 0;

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now;
  }

  offer(update: VoiceUpdate): void {
    if (!update.speak || update.kind === "heartbeat" || this.seen.has(update.key)) return;
    this.seen.add(update.key);
    const entry: Entry = { update, offeredAt: this.now(), order: this.order++ };
    if (update.kind === "status") {
      const spoken = this.statuses.get(update.runId ?? "");
      if (!this.working || (spoken && spoken.count >= NARRATION_MAX_STATUSES_PER_RUN)) return;
      if (spoken?.digest === textDigest(update.text)) return;
      this.status = entry;
      return;
    }
    // A result, ask, screen or failure makes any status line stale.
    this.status = undefined;
    this.items.push(entry);
  }

  setSpeech(state: { user: boolean; assistant: boolean }): void {
    this.speech = { user: state.user, assistant: state.assistant };
  }

  setRunWorking(working: boolean): void {
    this.working = working;
    if (!working) this.status = undefined;
  }

  noteDelegateAck(): void {
    this.working = true;
    this.ackAt = this.now();
  }

  /** Barge-in: clears pending status, keeps an unspoken result. */
  hush(): void {
    this.status = undefined;
  }

  /** Hang-up. */
  clear(): void {
    this.items = [];
    this.status = undefined;
    this.seen.clear();
    this.statuses.clear();
    this.speech = { user: false, assistant: false };
    this.working = true;
    this.ackAt = undefined;
    this.lastStatusAt = undefined;
  }

  /** The spoken update that is due now, or undefined. */
  take(): VoiceUpdate | undefined {
    const now = this.now();
    let best: Entry | undefined;
    for (const entry of this.items) {
      if (this.waitFor(entry, now) !== 0) continue;
      if (!best || this.before(entry, best)) best = entry;
    }
    if (best) {
      this.items = this.items.filter((entry) => entry !== best);
      return best.update;
    }
    const status = this.status;
    if (status && this.statusWait(status, now) === 0) {
      this.status = undefined;
      this.lastStatusAt = now;
      const runId = status.update.runId ?? "";
      this.statuses.set(runId, {
        count: (this.statuses.get(runId)?.count ?? 0) + 1,
        digest: textDigest(status.update.text),
      });
      return status.update;
    }
    return undefined;
  }

  /**
   * Milliseconds until something may be due: 0 when it is due now. undefined when time alone
   * will not make anything due, either because nothing is pending or because what is pending
   * waits for the talk to stop; `setSpeech` is the next moment worth checking then.
   */
  nextDueInMs(): number | undefined {
    const now = this.now();
    const waits = this.items.map((entry) => this.waitFor(entry, now));
    if (this.status) waits.push(this.statusWait(this.status, now));
    const due = waits.filter((wait): wait is number => wait !== undefined);
    return due.length === 0 ? undefined : Math.min(...due);
  }

  private get talking(): boolean {
    return this.speech.user || this.speech.assistant;
  }

  private before(a: Entry, b: Entry): boolean {
    const byKind = NARRATION_PRIORITY[a.update.kind] - NARRATION_PRIORITY[b.update.kind];
    return byKind === 0 ? a.order < b.order : byKind < 0;
  }

  /** Ms until a failure, ask, screen or result may be said; undefined while it can only wait for a gap. */
  private waitFor(entry: Entry, now: number): number | undefined {
    if (!this.talking) return 0;
    if (NARRATION_PRIORITY[entry.update.kind] !== 0) return undefined;
    return Math.max(0, entry.offeredAt + NARRATION_URGENT_WAIT_MS - now);
  }

  private statusWait(entry: Entry, now: number): number | undefined {
    if (!this.working || this.talking) return undefined;
    const readyAt = Math.max(
      (this.ackAt ?? entry.offeredAt) + NARRATION_FIRST_STATUS_MS,
      this.lastStatusAt === undefined ? 0 : this.lastStatusAt + NARRATION_STATUS_SPACING_MS,
    );
    return Math.max(0, readyAt - now);
  }
}
