import { z } from "zod";
import type { Prisma, PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";

type Client = PrismaClient | Prisma.TransactionClient;

/** The tree nodes a view shows, each as [level, index]. */
const ViewLinesSchema = z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)]));
export type LogViewLines = z.infer<typeof ViewLinesSchema>;

export interface LogViewState {
  /** How many log entries the view covers. */
  leafCount: number;
  lines: LogViewLines;
  shrinking: boolean;
}

export interface StoredLogView {
  /** Changes with every save; pass it back to save over it. */
  version: number;
  view: LogViewState;
  compaction: { lines: LogViewLines; shrinking: boolean };
  viewBytes: number;
  /** See `readLeavesBuiltThrough`. */
  leavesBuiltThrough: number;
}

export interface SaveLogViewInput {
  threadId: string;
  spaceId: string;
  view: LogViewState;
  compaction: { lines: LogViewLines; shrinking: boolean };
  viewBytes: number;
  leavesBuiltThrough: number;
}

export async function loadLogView(client: Client, threadId: string): Promise<StoredLogView | null> {
  const row = await client.chatLogView.findUnique({ where: { threadId } });
  if (!row) return null;
  const at = { table: "chat_log_views", id: threadId };
  return {
    version: row.version,
    view: {
      leafCount: row.leafCount,
      lines: readJsonColumn(ViewLinesSchema, row.lines, { ...at, column: "lines" }, "reject"),
      shrinking: row.shrinking,
    },
    compaction: {
      lines: readJsonColumn(
        ViewLinesSchema,
        row.compactionLines,
        { ...at, column: "compactionLines" },
        "reject",
      ),
      shrinking: row.compactionShrinking,
    },
    viewBytes: row.viewBytes,
    leavesBuiltThrough: row.leavesBuiltThrough,
  };
}

/**
 * How many leading log entries are all built, and every node that covers only them: where a
 * search for work to do starts. Zero before the thread has a view. Only the pass holding the
 * thread's lease raises it, when it has built everything that was ready, so nothing below it is
 * ever left to find.
 */
export async function readLeavesBuiltThrough(client: Client, threadId: string): Promise<number> {
  const row = await client.chatLogView.findUnique({
    where: { threadId },
    select: { leavesBuiltThrough: true },
  });
  return row?.leavesBuiltThrough ?? 0;
}

/**
 * Saves the view if it is still the version the caller read (`null` when it read none, to create
 * it). False means another writer got there first: the caller reloads and decides again.
 */
export async function saveLogView(
  client: Client,
  input: SaveLogViewInput,
  expectedVersion: number | null,
): Promise<boolean> {
  const data = {
    spaceId: input.spaceId,
    leafCount: input.view.leafCount,
    lines: input.view.lines,
    shrinking: input.view.shrinking,
    compactionLines: input.compaction.lines,
    compactionShrinking: input.compaction.shrinking,
    viewBytes: input.viewBytes,
    leavesBuiltThrough: input.leavesBuiltThrough,
  };
  if (expectedVersion === null) {
    const created = await client.chatLogView.createMany({
      data: [{ threadId: input.threadId, version: 1, ...data }],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
  const updated = await client.chatLogView.updateMany({
    where: { threadId: input.threadId, version: expectedVersion },
    data: { ...data, version: expectedVersion + 1 },
  });
  return updated.count === 1;
}
