import type { PrismaClient } from "@rakazo/db";
import type { OptChatDeps } from "./summary-requests.js";
import { ensureThreadLogSummarized } from "./summary-requests.js";
import { loadThreadLogView } from "./thread-log-view.js";

/** How long a turn waits for the messages before it to be summarized, before it goes on without. */
export const TURN_VIEW_WAIT_MS = 20_000;

/** How many log messages come before `seq`: the log's leaves are dense, in `seq` order. */
export function logLeavesBefore(prisma: PrismaClient, threadId: string, seq: number) {
  return prisma.chatLogEntry.count({ where: { threadId, message: { seq: { lt: seq } } } });
}

export type TurnView = {
  /** The `<chat>` block the model reads, undefined when the conversation has no lines yet. */
  text: string | undefined;
  /** How many log messages the view covers: the turn's own messages come after them. */
  boundaryLeaf: number;
  /** False when a message before the boundary was still not summarized at the deadline. */
  complete: boolean;
};

/**
 * The conversation as a turn reads it: the persisted view of the thread's log, cut so it ends
 * before the messages with `seq` at or after `beforeMessageSeq` (the turn's own messages, which
 * the prompt carries whole). Waits, up to `waitMs`, for every earlier message to be summarized;
 * whatever is still unbuilt reads as the placeholder. Rendered before anything of the turn is
 * logged, so the view of one turn is a byte prefix of the next one's until a batch merges lines.
 */
export async function renderTurnView(
  deps: OptChatDeps,
  threadId: string,
  input: {
    beforeMessageSeq: number;
    /** The member whose turn this is, who pays for the summaries it waits for. */
    requesterId: string;
    waitMs?: number;
  },
): Promise<TurnView> {
  const { complete } = await ensureThreadLogSummarized(deps, threadId, {
    beforeMessageSeq: input.beforeMessageSeq,
    deadline: Date.now() + (input.waitMs ?? TURN_VIEW_WAIT_MS),
    requesterId: input.requesterId,
  });
  const view = await loadThreadLogView(deps.prisma, threadId);
  if (!view) return { text: undefined, boundaryLeaf: 0, complete };
  const boundaryLeaf = await logLeavesBefore(deps.prisma, threadId, input.beforeMessageSeq);
  const cut = await view.renderBefore(boundaryLeaf);
  return {
    text: cut.lines ? cut.text : undefined,
    boundaryLeaf: Math.min(boundaryLeaf, view.leafCount),
    complete,
  };
}
