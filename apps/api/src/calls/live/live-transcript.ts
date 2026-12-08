import type { Actor } from "@rakazo/contracts";
import { CALL_TRANSCRIPT_MAX_ENTRIES, sliceWellFormed } from "@rakazo/core";
import type { RouterDeps } from "../../router.js";
import type { CallTranscriptEntry } from "../end-call.js";
import { attachCallTranscript, endCall } from "../end-call.js";

/** The schema's own bound for one stored turn. */
export const LIVE_TRANSCRIPT_ENTRY_MAX_CHARS = 4096;

interface Turn {
  itemId: string;
  entry: CallTranscriptEntry;
}

/**
 * The final turns of one live call, for its hang-up marker. Only finals are kept (no deltas, no
 * audio), at most `CALL_TRANSCRIPT_MAX_ENTRIES` of them with the newest winning, each cut at the
 * stored bound. While a secret is being asked for nothing is kept, and what the call's delegates
 * stored in the thread is left out here so the thread is not told twice.
 */
export class TranscriptRecorder {
  private turns: Turn[] = [];
  private secretPending = false;
  private readonly now: () => number;

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now;
  }

  setSecretPending(pending: boolean): void {
    this.secretPending = pending;
  }

  /** A final turn. The same item again replaces its earlier text. */
  final(role: "user" | "assistant", itemId: string, text: string): void {
    const trimmed = text.trim();
    if (this.secretPending || !trimmed) return;
    const entry: CallTranscriptEntry = {
      role: role === "user" ? "user" : "bot",
      text: sliceWellFormed(trimmed, LIVE_TRANSCRIPT_ENTRY_MAX_CHARS),
      at: new Date(this.now()).toISOString(),
    };
    const existing = this.turns.findIndex(
      (turn) => turn.itemId === itemId && turn.entry.role === entry.role,
    );
    if (existing === -1) {
      this.turns.push({ itemId, entry });
      if (this.turns.length > CALL_TRANSCRIPT_MAX_ENTRIES) this.turns.shift();
    } else {
      this.turns[existing] = { itemId, entry: { ...entry, at: this.turns[existing]!.entry.at } };
    }
  }

  /** User turns the thread already holds as messages a delegate stored. */
  omit(itemIds: readonly string[]): void {
    if (itemIds.length === 0) return;
    const gone = new Set(itemIds);
    this.turns = this.turns.filter(
      (turn) => !(turn.entry.role === "user" && gone.has(turn.itemId)),
    );
  }

  entries(): CallTranscriptEntry[] {
    return this.turns.map((turn) => ({ ...turn.entry }));
  }
}

/**
 * Files the call's hang-up with the recorded transcript on its marker. When the marker was filed
 * first (a control request landed on another instance, or the hang-up of a resumed call came
 * before its session closed), this session's turns are added to it after the earlier ones, once.
 */
export async function endLiveCall(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string },
  input: { callId: string; durationSeconds?: number; recorder: TranscriptRecorder },
): Promise<{ runId?: string }> {
  const transcript = input.recorder.entries();
  const filed = await endCall(deps, actor, target, {
    callId: input.callId,
    ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
    ...(transcript.length > 0 ? { transcript } : {}),
  });
  if (filed.runId === undefined && transcript.length > 0) {
    await attachCallTranscript(deps, actor, target, { callId: input.callId, transcript });
  }
  return filed;
}
