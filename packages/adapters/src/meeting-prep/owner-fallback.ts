import { displayName } from "@rakazo/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  isUniqueViolation,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { notifyRun } from "../runs/lifecycle/run-notifications.js";

/**
 * Posts one short line the code wrote itself to the owner's thread, once for each `nonce`, and
 * tells only the owner's devices. Returns whether this call posted it; a concurrent check that
 * posted first leaves nothing to do.
 */
export async function postOwnerFallback(
  deps: ExecutorDeps,
  routine: { spaceId: string; userId: string; botId: string; threadId: string },
  fallback: { text: string; nonce: string },
): Promise<boolean> {
  const { threadId } = routine;
  const blocks = [{ kind: "text" as const, text: fallback.text }];
  const clientNonce = fallback.nonce;
  let seq: number;
  try {
    const posted = await deps.prisma.$transaction(async (tx) => {
      const existing = await tx.message.findUnique({
        where: { threadId_clientNonce: { threadId, clientNonce } },
        select: { id: true },
      });
      if (existing) return null;
      const message = await createThreadMessageInTransaction(tx, {
        threadId,
        botId: routine.botId,
        role: "bot",
        blocks,
        clientNonce,
      });
      return appendEventInTransaction(tx, {
        spaceId: routine.spaceId,
        threadId,
        botId: routine.botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: "bot", blocks },
      });
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
    if (!posted) return false;
    seq = posted.seq;
  } catch (error) {
    // A concurrent check posted it first.
    if (isUniqueViolation(error)) return false;
    throw error;
  }
  await deps.events.notify(threadId, seq);
  const bot = await deps.prisma.bot.findUnique({
    where: { id: routine.botId },
    select: { name: true },
  });
  await notifyRun(
    deps,
    {
      spaceId: routine.spaceId,
      userId: routine.userId,
      botId: routine.botId,
      threadId,
      trigger: "routine",
    },
    {
      kind: "completion",
      title: displayName(bot?.name ?? "", "Bot"),
      body: fallback.text,
      botId: routine.botId,
      threadId,
    },
    { ownerOnly: true },
  );
  return true;
}
