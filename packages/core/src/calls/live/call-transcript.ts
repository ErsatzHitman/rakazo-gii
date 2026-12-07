import type { MessageBlock } from "@rakazo/contracts";
import type { CallExchange } from "../call-session.js";

export interface TimedExchange extends CallExchange {
  at?: string;
}

/** A live call keeps at most this many final turns on its marker. */
export const CALL_TRANSCRIPT_MAX_ENTRIES = 200;

/**
 * Merges the persisted marker transcript into the call's message-derived lines, ordered by `at`
 * where known. A line without `at` keeps its place among the lines around it.
 */
export function mergeCallTranscript(
  lines: readonly TimedExchange[],
  marker: { blocks: readonly MessageBlock[] } | undefined,
): CallExchange[] {
  const block = marker?.blocks.find((candidate) => candidate.kind === "voice_call");
  const stored: TimedExchange[] =
    block?.kind === "voice_call"
      ? (block.transcript ?? [])
          .slice(0, CALL_TRANSCRIPT_MAX_ENTRIES)
          .map(({ role, text, at }) => ({ role, text, at }))
      : [];
  if (stored.length === 0) return lines.map(({ role, text }) => ({ role, text }));

  // Insertion keeps both inputs in their own order: a stored entry goes before the first line
  // that is known to be later, and after every line it cannot be placed against.
  const merged: TimedExchange[] = [...lines];
  for (const entry of stored) {
    const at = Date.parse(entry.at ?? "");
    let index = merged.length;
    if (Number.isFinite(at)) {
      const later = merged.findIndex((line) => Date.parse(line.at ?? "") > at);
      if (later !== -1) index = later;
    }
    merged.splice(index, 0, entry);
  }
  return merged.map(({ role, text }) => ({ role, text }));
}
