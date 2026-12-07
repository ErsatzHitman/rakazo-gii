// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { MessageBlock } from "@rakazo/contracts";
import type { CallExchange } from "../call-session.js";

export interface TimedExchange extends CallExchange {
  at?: string;
}

/** Merges the persisted marker transcript into the call's message-derived lines, ordered by `at` where known. */
export function mergeCallTranscript(
  lines: readonly TimedExchange[],
  _marker: { blocks: readonly MessageBlock[] } | undefined,
): CallExchange[] {
  return lines.map(({ role, text }) => ({ role, text }));
}
