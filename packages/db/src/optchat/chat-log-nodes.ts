import type { Prisma, PrismaClient } from "../database/client.js";
import { createRowId } from "../database/row-id.js";

type Client = PrismaClient | Prisma.TransactionClient;

export interface LogNodeKey {
  level: number;
  index: number;
}

export interface LogNodeInput extends LogNodeKey {
  threadId: string;
  spaceId: string;
  content: string;
  /** UTF-8 bytes of `content`. */
  size: number;
  /** How many tries the summary took to fit its line limit. */
  attempts: number;
}

export interface LogNode extends LogNodeKey {
  content: string;
  size: number;
  attempts: number;
}

export function logNodeKey(node: LogNodeKey): string {
  return `${node.level}:${node.index}`;
}

/**
 * Stores a built node, once. A node that already exists is returned as stored and never
 * overwritten: the first summary of a range is the one the view and every later parent use.
 */
export async function insertLogNode(client: Client, input: LogNodeInput): Promise<LogNode> {
  await client.chatLogNode.createMany({
    data: [
      {
        id: createRowId(),
        threadId: input.threadId,
        spaceId: input.spaceId,
        level: input.level,
        index: input.index,
        content: input.content,
        size: input.size,
        lengthTries: input.attempts,
      },
    ],
    skipDuplicates: true,
  });
  const stored = await client.chatLogNode.findUniqueOrThrow({
    where: {
      threadId_level_index: { threadId: input.threadId, level: input.level, index: input.index },
    },
    select: { level: true, index: true, content: true, size: true, lengthTries: true },
  });
  return {
    level: stored.level,
    index: stored.index,
    content: stored.content,
    size: stored.size,
    attempts: stored.lengthTries,
  };
}

/** The built nodes among `keys`, by `logNodeKey`. */
export async function readLogNodes(
  client: Client,
  threadId: string,
  keys: readonly LogNodeKey[],
): Promise<Map<string, { content: string; size: number }>> {
  const nodes = new Map<string, { content: string; size: number }>();
  if (!keys.length) return nodes;
  const rows = await client.chatLogNode.findMany({
    where: { threadId, OR: keys.map(({ level, index }) => ({ level, index })) },
    select: { level: true, index: true, content: true, size: true },
  });
  for (const row of rows) nodes.set(logNodeKey(row), { content: row.content, size: row.size });
  return nodes;
}

export interface UnbuiltLeavesOptions {
  limit: number;
  /** Skips leaves before this index: everything earlier is known to be built. */
  fromIndex?: number;
}

/** Leaf indexes that have an entry but no level-0 node, ascending. */
export async function unbuiltLeafIndexes(
  client: Client,
  threadId: string,
  options: UnbuiltLeavesOptions,
): Promise<number[]> {
  const rows = await client.$queryRaw<Array<{ index: number }>>`
    SELECT e."index" FROM chat_log_entries e
    WHERE e."threadId" = ${threadId} AND e."index" >= ${options.fromIndex ?? 0}
      AND NOT EXISTS (
        SELECT 1 FROM chat_log_nodes n
        WHERE n."threadId" = e."threadId" AND n."level" = 0 AND n."index" = e."index")
    ORDER BY e."index"
    LIMIT ${options.limit}`;
  return rows.map((row) => row.index);
}

/** The deepest tree a thread can have: 2^40 messages. */
const MAX_LEVEL = 40;

/**
 * Parents not yet built whose two children are, lowest level first, then by index. With
 * `leavesBuiltThrough`, only parents that cover a message at or after it are looked at: a node
 * covering only earlier messages is known to be built. Each level is read from its own first
 * index on, so the search costs what lies after that point, never the whole thread.
 */
export async function readyMerges(
  client: Client,
  threadId: string,
  options: { limit: number; leavesBuiltThrough?: number },
): Promise<LogNodeKey[]> {
  const from = options.leavesBuiltThrough ?? 0;
  const rows = await client.$queryRaw<LogNodeKey[]>`
    SELECT ready."level" + 1 AS "level", ready."index" / 2 AS "index"
    FROM generate_series(0, ${MAX_LEVEL}::int) AS levels("level")
    CROSS JOIN LATERAL (
      SELECT left_child."level", left_child."index"
      FROM chat_log_nodes left_child
      JOIN chat_log_nodes right_child
        ON right_child."threadId" = left_child."threadId"
        AND right_child."level" = left_child."level"
        AND right_child."index" = left_child."index" + 1
      WHERE left_child."threadId" = ${threadId}
        AND left_child."level" = levels."level"
        AND left_child."index" >= 2 * (${from}::bigint >> (levels."level" + 1))
        AND left_child."index" % 2 = 0
        AND NOT EXISTS (
          SELECT 1 FROM chat_log_nodes parent
          WHERE parent."threadId" = left_child."threadId"
            AND parent."level" = left_child."level" + 1
            AND parent."index" = left_child."index" / 2)
      ORDER BY left_child."index"
      LIMIT ${options.limit}
    ) ready
    ORDER BY ready."level", ready."index"
    LIMIT ${options.limit}`;
  return rows.map((row) => ({ level: Number(row.level), index: Number(row.index) }));
}
