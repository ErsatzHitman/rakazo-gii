import { leafSource } from "./leaf-text.js";
import type { LogStore } from "./log-store.js";

const PAGE = 32;

/**
 * Whether a message before `beforeSeq` still lacks a built leaf: one not yet in the log, or one
 * whose node is not built. A specialist still working is not waited for: its leaf is built once
 * its card settles.
 */
export async function leavesPendingBefore(store: LogStore, beforeSeq: number): Promise<boolean> {
  const lastEntry = await store.lastEntry();
  for (let afterSeq = lastEntry?.seq ?? -1; ; ) {
    const rows = await store.messagesAfter(afterSeq, PAGE);
    const last = rows.at(-1);
    if (!last) break;
    if (rows.some((row) => row.seq < beforeSeq && leafSource(row) !== undefined)) return true;
    if (last.seq >= beforeSeq || rows.length < PAGE) break;
    afterSeq = last.seq;
  }
  // Every leaf before the frontier is built: the search starts there, not at the thread's start.
  for (let fromIndex = await store.leavesBuiltThrough(); ; ) {
    const indexes = await store.unbuiltLeaves({ limit: PAGE, fromIndex });
    const lastIndex = indexes.at(-1);
    if (lastIndex === undefined) return false;
    for (const { message } of await store.leaves(indexes)) {
      // Entries follow `seq`, so the first one at or after the boundary ends the search.
      if (message.seq >= beforeSeq) return false;
      if (!leafSource(message)?.deferred) return true;
    }
    if (indexes.length < PAGE) return false;
    fromIndex = lastIndex + 1;
  }
}
