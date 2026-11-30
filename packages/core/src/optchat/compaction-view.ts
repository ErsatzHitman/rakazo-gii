import type { OptChatLimits } from "./limits.js";
import { OPTCHAT_LIMITS } from "./limits.js";
import type { NodeKey } from "./nodes.js";
import { nodeEnd, nodeFirst } from "./nodes.js";
import { shrinkView } from "./shrink.js";
import type { ViewState } from "./view.js";
import { cutView } from "./view.js";

/** A smaller view of the same chat that compactions read, so they share one cached prefix. */
export type CompactionViewState = ViewState;

export type CompactionSyncOptions = {
  readonly isBuilt: (key: NodeKey) => boolean;
  readonly lineBytes: (key: NodeKey) => number;
  /** The chat view merged a batch since the last sync. */
  readonly chatMerged: boolean;
  readonly limits?: Pick<OptChatLimits, "compactionViewLowBytes" | "compactionViewHighBytes">;
};

export type CompactionSyncResult = {
  readonly view: CompactionViewState;
  /** The compaction view was rebuilt from the chat view, so its cached prefix is gone. */
  readonly rebuilt: boolean;
};

/**
 * Keeps the compaction view in step with the chat view: it starts as the chat view merged down to
 * its low mark, then takes the chat's new lines, and merges down again once it passes its high mark
 * or the chat view merged.
 */
export function syncCompactionView(
  compaction: CompactionViewState | undefined,
  chat: ViewState,
  options: CompactionSyncOptions,
): CompactionSyncResult {
  const { compactionViewLowBytes: low, compactionViewHighBytes: high } =
    options.limits ?? OPTCHAT_LIMITS;
  const shrink = (view: CompactionViewState) =>
    shrinkView(view, { isBuilt: options.isBuilt, lineBytes: options.lineBytes, high, low }).view;

  const grown = compaction && !options.chatMerged ? appendChatLines(compaction, chat) : undefined;
  if (grown) return { view: shrink(grown), rebuilt: false };
  return {
    view: shrink({ leafCount: chat.leafCount, lines: chat.lines, shrinking: true }),
    rebuilt: true,
  };
}

function appendChatLines(
  compaction: CompactionViewState,
  chat: ViewState,
): CompactionViewState | undefined {
  if (compaction.leafCount > chat.leafCount) return undefined;
  const fresh = chat.lines.filter((line) => nodeEnd(line) > compaction.leafCount);
  const [oldest] = fresh;
  if (oldest && nodeFirst(oldest) !== compaction.leafCount) return undefined;
  return {
    leafCount: chat.leafCount,
    lines: [...compaction.lines, ...fresh],
    shrinking: compaction.shrinking,
  };
}

/**
 * The built lines a compaction of `target` reads: those before the message for a message, and up to
 * the merge's last message for a merge. It stops at the first unbuilt line, so it never holds a
 * placeholder.
 */
export function compactionContextFor(
  view: CompactionViewState,
  target: NodeKey,
  isBuilt: (key: NodeKey) => boolean,
): NodeKey[] {
  const boundary = Math.min(
    view.leafCount,
    target.level === 0 ? nodeFirst(target) : nodeEnd(target),
  );
  const lines = cutView(view, boundary);
  const firstUnbuilt = lines.findIndex((line) => !isBuilt(line));
  return firstUnbuilt < 0 ? lines : lines.slice(0, firstUnbuilt);
}
