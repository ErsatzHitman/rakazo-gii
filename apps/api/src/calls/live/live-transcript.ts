import type { Actor } from "@rakazo/contracts";
import { CALL_TRANSCRIPT_MAX_ENTRIES, sliceWellFormed } from "@rakazo/core";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { RouterDeps } from "../../router.js";
import type { CallTranscriptEntry } from "../end-call.js";
import { callMarkerClientNonce, endCall } from "../end-call.js";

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
 * Files the call's hang-up with the recorded transcript on its marker. When another instance
 * filed the marker first (a control request landed there), the marker is edited to carry the
 * transcript instead, once: a marker that already has one is left as it is.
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
    await attachTranscript(deps, actor, target, input.callId, transcript);
  }
  return filed;
}

async function attachTranscript(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string },
  callId: string,
  transcript: readonly CallTranscriptEntry[],
): Promise<void> {
  const eventSeq = await deps.prisma.$transaction(async (tx) => {
    // Match clearThread: thread first, then messages.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    const marker = await tx.message.findUnique({
      where: {
        threadId_clientNonce: {
          threadId: target.threadId,
          clientNonce: callMarkerClientNonce(callId),
        },
      },
      select: { id: true, blocks: true },
    });
    if (!marker) return undefined;
    const card = storedMessageBlocks(marker).find(
      (block) => block.kind === "voice_call" && block.callId === callId,
    );
    if (card?.kind !== "voice_call" || card.transcript?.length) return undefined;
    const changed = changeMessageBlocks(marker, (block) =>
      block === card ? { ...card, transcript: [...transcript] } : block,
    );
    if (!changed) return undefined;
    await tx.message.update({ where: { id: marker.id }, data: { blocks: changed.stored } });
    const event = await appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      type: "thread.message.updated",
      payload: { messageId: marker.id, role: "bot", blocks: changed.blocks, callId },
    });
    return event.seq;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (eventSeq !== undefined) await deps.events.notify(target.threadId, eventSeq);
}
