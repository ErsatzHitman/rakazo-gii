import type { NodeKey } from "@rakazo/core";
import type { LogViewLines, LogViewState, PrismaClient, StoredLogView } from "@rakazo/db";
import {
  assignLogEntries,
  insertLogNode,
  lastLogEntry,
  loadLogView,
  readLeavesBuiltThrough,
  readLogNodes,
  readyMerges,
  saveLogView,
  unbuiltLeafIndexes,
} from "@rakazo/db";
import { loadSpacePeople } from "../runtime/context/history-speakers.js";
import type { LogMessage } from "./leaf-text.js";

export interface SummarizedThread {
  id: string;
  spaceId: string;
  /** The thread's owner. */
  userId: string;
  botId: string;
}

export type LogRow = LogMessage & { seq: number };

export type BuiltNode = { content: string; size: number };

export type ViewSave = {
  view: LogViewState;
  compaction: { lines: LogViewLines; shrinking: boolean };
  viewBytes: number;
  /** See `LogStore.leavesBuiltThrough`. */
  leavesBuiltThrough: number;
};

/** What a summarizing pass reads and writes of one thread's conversation log. */
export interface LogStore {
  lastEntry(): Promise<{ index: number; seq: number } | null>;
  /** Messages after `seq`, oldest first. */
  messagesAfter(seq: number, take: number): Promise<LogRow[]>;
  /** Gives each message its leaf index; one that has one keeps it. */
  assign(messageIds: readonly string[]): Promise<Array<{ index: number; messageId: string }>>;
  leaves(indexes: readonly number[]): Promise<Array<{ index: number; message: LogRow }>>;
  /**
   * How many leading leaves are all built, with every node that covers only them: where the search
   * for work starts. Zero before the view is first saved.
   */
  leavesBuiltThrough(): Promise<number>;
  /** Leaves with an entry and no node, ascending. */
  unbuiltLeaves(options: { limit: number; fromIndex?: number }): Promise<number[]>;
  /** Built pairs whose parent is not built and covers a leaf from `leavesBuiltThrough` on, lowest level first. */
  readyMerges(limit: number, leavesBuiltThrough: number): Promise<NodeKey[]>;
  readNodes(keys: readonly NodeKey[]): Promise<Map<string, BuiltNode>>;
  /** The first node stored for the key wins: what comes back is what is stored. */
  insertNode(node: {
    key: NodeKey;
    content: string;
    size: number;
    attempts: number;
  }): Promise<BuiltNode>;
  loadView(): Promise<StoredLogView | null>;
  /** False when the view is no longer at `expectedVersion`. */
  saveView(view: ViewSave, expectedVersion: number | null): Promise<boolean>;
  /** Who is who in a space several people share; null in a personal space. */
  people(rows: readonly LogRow[]): Promise<ReadonlyMap<string, string> | null>;
}

const MESSAGE_SELECT = {
  id: true,
  threadId: true,
  seq: true,
  role: true,
  authorUserId: true,
  blocks: true,
  clientNonce: true,
} as const;

/** Keys per lookup: a query names each node, so a long list is read in parts. */
const READ_CHUNK = 400;

export function prismaLogStore(prisma: PrismaClient, thread: SummarizedThread): LogStore {
  const threadId = thread.id;
  let memberCount: Promise<number> | undefined;
  return {
    lastEntry: () => lastLogEntry(prisma, threadId),
    messagesAfter: (seq, take) =>
      prisma.message.findMany({
        where: { threadId, seq: { gt: seq } },
        orderBy: { seq: "asc" },
        take,
        select: MESSAGE_SELECT,
      }),
    assign: (messageIds) =>
      assignLogEntries(prisma, { threadId, spaceId: thread.spaceId, messageIds }),
    leaves: async (indexes) => {
      if (!indexes.length) return [];
      const rows = await prisma.chatLogEntry.findMany({
        where: { threadId, index: { in: [...indexes] } },
        orderBy: { index: "asc" },
        select: { index: true, message: { select: MESSAGE_SELECT } },
      });
      return rows.map(({ index, message }) => ({ index, message }));
    },
    leavesBuiltThrough: () => readLeavesBuiltThrough(prisma, threadId),
    unbuiltLeaves: (options) => unbuiltLeafIndexes(prisma, threadId, options),
    readyMerges: (limit, leavesBuiltThrough) =>
      readyMerges(prisma, threadId, { limit, leavesBuiltThrough }),
    readNodes: async (keys) => {
      const found = new Map<string, BuiltNode>();
      for (let from = 0; from < keys.length; from += READ_CHUNK) {
        const chunk = await readLogNodes(prisma, threadId, keys.slice(from, from + READ_CHUNK));
        for (const [id, node] of chunk) found.set(id, node);
      }
      return found;
    },
    insertNode: async ({ key, content, size, attempts }) => {
      const stored = await insertLogNode(prisma, {
        threadId,
        spaceId: thread.spaceId,
        level: key.level,
        index: key.index,
        content,
        size,
        attempts,
      });
      return { content: stored.content, size: stored.size };
    },
    loadView: () => loadLogView(prisma, threadId),
    saveView: (view, expectedVersion) =>
      saveLogView(prisma, { threadId, spaceId: thread.spaceId, ...view }, expectedVersion),
    people: async (rows) => {
      memberCount ??= prisma.spaceMember.count({ where: { spaceId: thread.spaceId } });
      return loadSpacePeople(prisma, await memberCount, thread.userId, [...rows]);
    },
  };
}
