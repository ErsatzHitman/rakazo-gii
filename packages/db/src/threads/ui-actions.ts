import type { MessageBlock, UiSubmission } from "@rakazo/contracts";
import {
  checkUiSubmission,
  MessageBlock as MessageBlockSchema,
  uiSubmissionText,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { THREAD_LOCK_TRANSACTION_OPTIONS } from "../database/transaction-retry.js";
import { contentEncryptionOf } from "../encryption/content-encryption.js";
import { appendEventInTransaction } from "./events.js";
import { changeMessageBlocks, storedMessageBlocks } from "./message-blocks.js";

type UiBlock = Extract<MessageBlock, { kind: "ui" }>;

/** The person's submit could not be taken: the surface is gone, already sent, or the values are wrong. */
export class UiActionError extends ClientError {
  constructor(kind: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST", message: string, code?: string) {
    super(kind, message, code);
    this.name = "UiActionError";
  }
}

function uiBlock(blocks: readonly MessageBlock[]): UiBlock | undefined {
  const parsed = MessageBlockSchema.safeParse(blocks.find((entry) => entry.kind === "ui"));
  return parsed.success && parsed.data.kind === "ui" ? parsed.data : undefined;
}

export type UiActionResult = {
  threadId: string;
  /** The event to notify; null when the action is not `once` and nothing was written. */
  seq: number | null;
  /** The message to send as the person. */
  text: string;
  /** When the submit was recorded on the block; null when nothing was written. */
  submittedAt: string | null;
};

/**
 * Takes a person's `submit` on a bot's interface: re-checks the values against the stored
 * surface, and for a `once` action records them on the block (one submit per surface) and
 * appends the message update. The caller then sends `text` as the person's reply.
 */
export async function submitUiAction(
  prisma: PrismaClient,
  input: {
    spaceId: string;
    threadId: string;
    messageId: string;
    userId: string;
    submission: UiSubmission;
    now?: Date;
  },
): Promise<UiActionResult> {
  await contentEncryptionOf(prisma)?.ring.all(input.spaceId);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Thread row first, as every answer and run write takes it.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${input.threadId} FOR UPDATE`;
    const message = await tx.message.findFirst({
      where: { id: input.messageId, threadId: input.threadId, role: "bot" },
      select: { id: true, threadId: true, blocks: true, botId: true, runId: true },
    });
    const block = message && uiBlock(storedMessageBlocks(message));
    if (!message || !block) throw new UiActionError("NOT_FOUND", "This interface is gone");
    if (block.submitted)
      throw new UiActionError("CONFLICT", "This interface was already sent", "ui_already_sent");
    const reason = checkUiSubmission(block.surface, input.submission);
    if (reason)
      throw new UiActionError("BAD_REQUEST", "These values cannot be sent", `ui_${reason}`);
    const text = uiSubmissionText(block.surface, input.submission);
    const action = block.surface.actions?.[input.submission.action];
    if (action?.type !== "submit" || action.once === false || !message.botId)
      return { threadId: input.threadId, seq: null, text, submittedAt: null };
    const submitted = { ...input.submission, at: (input.now ?? new Date()).toISOString() };
    const seq = await writeUiBlock(tx, input.spaceId, message, (entry) => ({
      ...entry,
      submitted,
    }));
    return seq === null
      ? { threadId: input.threadId, seq: null, text, submittedAt: null }
      : { threadId: input.threadId, seq, text, submittedAt: submitted.at };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
}

type UiMessage = {
  id: string;
  threadId: string;
  blocks: unknown;
  botId: string | null;
  runId: string | null;
};

async function writeUiBlock(
  tx: Prisma.TransactionClient,
  spaceId: string,
  message: UiMessage,
  change: (block: UiBlock) => UiBlock,
): Promise<number | null> {
  if (!message.botId) return null;
  const changed = changeMessageBlocks(message, (entry) =>
    entry.kind === "ui" ? change(entry as UiBlock) : entry,
  );
  if (!changed) return null;
  await tx.message.update({ where: { id: message.id }, data: { blocks: changed.stored } });
  const event = await appendEventInTransaction(tx, {
    spaceId,
    threadId: message.threadId,
    botId: message.botId,
    runId: message.runId ?? undefined,
    // The surface changes whatever became of the run that showed it.
    allowCancelledRun: true,
    type: "thread.message.updated",
    payload: { messageId: message.id, role: "bot", blocks: changed.blocks },
  });
  return event.seq;
}

/**
 * Opens a surface again after its submit was recorded but the message carrying it could not be
 * sent, so the person can send it once the cause is fixed. Only the submit recorded `at` is undone.
 */
export async function reopenUiAction(
  prisma: PrismaClient,
  input: { spaceId: string; threadId: string; messageId: string; at: string },
): Promise<number | null> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${input.threadId} FOR UPDATE`;
    const message = await tx.message.findFirst({
      where: { id: input.messageId, threadId: input.threadId, role: "bot" },
      select: { id: true, threadId: true, blocks: true, botId: true, runId: true },
    });
    const block = message && uiBlock(storedMessageBlocks(message));
    if (!message || block?.submitted?.at !== input.at) return null;
    return writeUiBlock(tx, input.spaceId, message, ({ submitted: _sent, ...rest }) => rest);
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
}
