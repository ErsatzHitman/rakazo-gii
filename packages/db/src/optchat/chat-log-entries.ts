import type { Prisma, PrismaClient } from "../database/client.js";
import { THREAD_LOCK_TRANSACTION_OPTIONS } from "../database/transaction-retry.js";

type Client = PrismaClient | Prisma.TransactionClient;

/** A message's leaf in its thread's conversation log. Indexes are dense, from 0, in `seq` order. */
export interface LogEntry {
  index: number;
  messageId: string;
  seq: number;
}

const ENTRY_SELECT = { index: true, messageId: true, message: { select: { seq: true } } } as const;

function toEntry(row: { index: number; messageId: string; message: { seq: number } }): LogEntry {
  return { index: row.index, messageId: row.messageId, seq: row.message.seq };
}

export async function lastLogEntry(client: Client, threadId: string): Promise<LogEntry | null> {
  const row = await client.chatLogEntry.findFirst({
    where: { threadId },
    orderBy: { index: "desc" },
    select: ENTRY_SELECT,
  });
  return row ? toEntry(row) : null;
}

export async function logEntriesByIndex(
  client: Client,
  threadId: string,
  indexes: readonly number[],
): Promise<LogEntry[]> {
  if (!indexes.length) return [];
  const rows = await client.chatLogEntry.findMany({
    where: { threadId, index: { in: [...indexes] } },
    orderBy: { index: "asc" },
    select: ENTRY_SELECT,
  });
  return rows.map(toEntry);
}

export async function logEntryAt(
  client: Client,
  threadId: string,
  index: number,
): Promise<LogEntry | null> {
  return (await logEntriesByIndex(client, threadId, [index]))[0] ?? null;
}

export async function logEntryForMessage(
  client: Client,
  messageId: string,
): Promise<(LogEntry & { threadId: string }) | null> {
  const row = await client.chatLogEntry.findUnique({
    where: { messageId },
    select: { ...ENTRY_SELECT, threadId: true },
  });
  return row ? { ...toEntry(row), threadId: row.threadId } : null;
}

export interface AssignLogEntriesInput {
  threadId: string;
  spaceId: string;
  messageIds: readonly string[];
}

/**
 * Gives each message its leaf index: new messages are appended in `seq` order after the current
 * last entry, and a message that already has one keeps it. Entries are only ever inserted. The
 * thread row is locked while appending, so concurrent callers cannot interleave. Returns every
 * requested message's entry, in the order requested.
 */
export async function assignLogEntries(
  client: Client,
  input: AssignLogEntriesInput,
): Promise<Array<{ index: number; messageId: string }>> {
  const wanted = [...new Set(input.messageIds)];
  if (!wanted.length) return [];
  const append = async (tx: Prisma.TransactionClient) => {
    const existing = await tx.chatLogEntry.findMany({
      where: { threadId: input.threadId, messageId: { in: wanted } },
      select: { messageId: true },
    });
    const assigned = new Set(existing.map((row) => row.messageId));
    const fresh = wanted.filter((id) => !assigned.has(id));
    if (fresh.length) {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${input.threadId} FOR NO KEY UPDATE`;
      const messages = await tx.message.findMany({
        where: { threadId: input.threadId, id: { in: fresh } },
        orderBy: { seq: "asc" },
        select: { id: true },
      });
      if (messages.length !== fresh.length)
        throw new Error(`Messages to log are not all in thread ${input.threadId}`);
      const last = await lastLogEntry(tx, input.threadId);
      const first = last ? last.index + 1 : 0;
      await tx.chatLogEntry.createMany({
        data: messages.map((message, offset) => ({
          threadId: input.threadId,
          spaceId: input.spaceId,
          index: first + offset,
          messageId: message.id,
        })),
        skipDuplicates: true,
      });
    }
    return tx.chatLogEntry.findMany({
      where: { threadId: input.threadId, messageId: { in: wanted } },
      select: { index: true, messageId: true },
    });
  };
  const rows =
    "$transaction" in client
      ? await client.$transaction(append, THREAD_LOCK_TRANSACTION_OPTIONS)
      : await append(client);
  const byMessage = new Map(rows.map((row) => [row.messageId, row.index]));
  return wanted.map((messageId) => {
    const index = byMessage.get(messageId);
    if (index === undefined) throw new Error(`Message ${messageId} was not given a log entry`);
    return { index, messageId };
  });
}
