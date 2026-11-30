import type { NodeKey } from "@rakazo/core";
import { nodeEnd, nodeId } from "@rakazo/core";
import type { StoredLogView } from "@rakazo/db";
import type { BuiltNode, LogRow, LogStore, SummarizedThread, ViewSave } from "./log-store.js";

export const FAKE_THREAD: SummarizedThread = {
  id: "thread-1",
  spaceId: "space-1",
  userId: "user-1",
  botId: "bot-1",
};

/** A conversation log in memory, behaving as the database one does. */
export function fakeLogStore() {
  const messages: LogRow[] = [];
  const entries: Array<{ index: number; messageId: string }> = [];
  const nodes = new Map<string, BuiltNode & { attempts: number }>();
  const state = {
    view: null as StoredLogView | null,
    saves: [] as ViewSave[],
    /** The save calls so far, and the one (counting from 1) another writer wins. */
    attempts: 0,
    conflictAt: null as number | null,
  };

  const built = (level: number, index: number) => nodes.has(nodeId({ level, index }));
  const entryRow = (message: LogRow | undefined, index: number) => ({
    index,
    message: message as LogRow,
  });

  const store: LogStore = {
    lastEntry: async () => {
      const last = entries.at(-1);
      const message = messages.find((row) => row.id === last?.messageId);
      return last && message ? { index: last.index, seq: message.seq } : null;
    },
    messagesAfter: async (seq, take) => messages.filter((row) => row.seq > seq).slice(0, take),
    assign: async (messageIds) =>
      messageIds.map((messageId) => {
        const known = entries.find((entry) => entry.messageId === messageId);
        if (known) return known;
        const entry = { index: entries.length, messageId };
        entries.push(entry);
        return entry;
      }),
    leaves: async (indexes) =>
      indexes.flatMap((index) => {
        const entry = entries[index];
        return entry
          ? [
              entryRow(
                messages.find((row) => row.id === entry.messageId),
                index,
              ),
            ]
          : [];
      }),
    leavesBuiltThrough: async () => state.view?.leavesBuiltThrough ?? 0,
    unbuiltLeaves: async ({ limit, fromIndex = 0 }) =>
      entries
        .filter((entry) => entry.index >= fromIndex && !built(0, entry.index))
        .slice(0, limit)
        .map((entry) => entry.index),
    readyMerges: async (limit, leavesBuiltThrough) => {
      const ready: NodeKey[] = [];
      for (const key of nodes.keys()) {
        const [level, index] = key.split(":").map(Number) as [number, number];
        const parent = { level: level + 1, index: index / 2 };
        // As the database one does: a parent covering only leaves before the frontier is not looked at.
        if (
          index % 2 === 0 &&
          built(level, index + 1) &&
          !built(parent.level, parent.index) &&
          nodeEnd(parent) > leavesBuiltThrough
        )
          ready.push(parent);
      }
      return ready.sort((a, b) => a.level - b.level || a.index - b.index).slice(0, limit);
    },
    readNodes: async (keys) =>
      new Map(
        keys.flatMap((key) => {
          const node = nodes.get(nodeId(key));
          return node ? [[nodeId(key), { content: node.content, size: node.size }] as const] : [];
        }),
      ),
    insertNode: async ({ key, content, size, attempts }) => {
      const stored = nodes.get(nodeId(key)) ?? { content, size, attempts };
      nodes.set(nodeId(key), stored);
      return { content: stored.content, size: stored.size };
    },
    loadView: async () => state.view,
    saveView: async (view, expectedVersion) => {
      state.attempts += 1;
      if (state.attempts === state.conflictAt) return false;
      if ((state.view?.version ?? null) !== expectedVersion) return false;
      state.saves.push(view);
      state.view = {
        version: (expectedVersion ?? 0) + 1,
        view: view.view,
        compaction: view.compaction,
        viewBytes: view.viewBytes,
        leavesBuiltThrough: view.leavesBuiltThrough,
      };
      return true;
    },
    people: async () => null,
  };

  return {
    store,
    nodes,
    entries,
    messages,
    state,
    /** Appends a message to the thread, as a commit would. */
    add(role: string, blocks: unknown, id = `message-${messages.length}`) {
      messages.push({
        id,
        threadId: FAKE_THREAD.id,
        seq: messages.length,
        role,
        blocks,
        authorUserId: null,
        clientNonce: null,
      });
      return id;
    },
    addText(text: string, role = "user") {
      return this.add(role, [{ kind: "text", text }]);
    },
    content(level: number, index: number) {
      return nodes.get(nodeId({ level, index }))?.content;
    },
    viewLines() {
      return (state.view?.view.lines ?? []).map(([level, index]) => `${level}:${index}`);
    },
  };
}
