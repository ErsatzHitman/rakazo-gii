import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { runAsSystem, runAsTenant } from "../database/row-security.js";
import {
  assignLogEntries,
  lastLogEntry,
  logEntriesByIndex,
  logEntryAt,
  logEntryForMessage,
} from "./chat-log-entries.js";
import { insertLogNode, readLogNodes, readyMerges, unbuiltLeafIndexes } from "./chat-log-nodes.js";
import { loadLogView, readLeavesBuiltThrough, saveLogView } from "./chat-log-view.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("conversation log (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `log-org-${suffix}`;
  const tenants = ["a", "b"].map((name) => ({
    userId: `log-user-${name}-${suffix}`,
    spaceId: `log-space-${name}-${suffix}`,
    botId: `log-bot-${name}-${suffix}`,
    threadId: `log-thread-${name}-${suffix}`,
  }));
  const [a, b] = tenants as [(typeof tenants)[0], (typeof tenants)[0]];
  let handle: ReturnType<typeof createDb>;
  let db: PrismaClient;
  const messageIds: string[] = [];

  const asA = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: a.spaceId, userId: a.userId }, fn);
  const asB = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: b.spaceId, userId: b.userId }, fn);
  const node = (level: number, index: number, content = `node ${level}:${index}`) => ({
    threadId: a.threadId,
    spaceId: a.spaceId,
    level,
    index,
    content,
    size: Buffer.byteLength(content),
    attempts: 1,
  });

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      handle = createDb(databaseUrl!, { encryptContent: true });
      db = handle.prisma;
      await db.organization.create({
        data: { id: organizationId, name: "Log", slug: organizationId, createdAt: new Date() },
      });
      for (const t of tenants) {
        await db.user.create({
          data: {
            id: t.userId,
            name: t.userId,
            email: `${t.userId}@rakazo.test`,
            emailVerified: true,
          },
        });
        await db.space.create({ data: { id: t.spaceId, organizationId, name: t.userId } });
        await db.bot.create({
          data: { id: t.botId, spaceId: t.spaceId, userId: t.userId, name: "Ada", color: "ink" },
        });
        await db.thread.create({
          data: { id: t.threadId, spaceId: t.spaceId, userId: t.userId, botId: t.botId },
        });
      }
      // Seq order differs from creation order, to show entries follow seq.
      for (const seq of [2, 0, 1, 3, 4]) {
        const message = await db.message.create({
          data: {
            threadId: a.threadId,
            seq,
            role: "user",
            blocks: [{ kind: "text", text: `message ${seq}` }],
          },
        });
        messageIds[seq] = message.id;
      }
    }),
  );

  afterAll(async () => {
    if (!handle) return;
    await runAsSystem("test cleanup", async () => {
      await db.organization.deleteMany({ where: { id: organizationId } });
      await db.user.deleteMany({ where: { id: { in: tenants.map((t) => t.userId) } } });
    });
    await db.$disconnect();
    await handle.pool.end();
  });

  it("gives messages dense indexes in seq order and keeps them on repeat", () =>
    asA(async () => {
      const first = await assignLogEntries(db, {
        threadId: a.threadId,
        spaceId: a.spaceId,
        messageIds: [messageIds[2]!, messageIds[0]!],
      });
      // The earlier message gets the earlier leaf, whatever order they were asked in.
      expect(first).toEqual([
        { index: 1, messageId: messageIds[2] },
        { index: 0, messageId: messageIds[0] },
      ]);

      const again = await assignLogEntries(db, {
        threadId: a.threadId,
        spaceId: a.spaceId,
        messageIds: [messageIds[0]!, messageIds[1]!, messageIds[3]!, messageIds[2]!],
      });
      // seq 1 was missing from the first call, so it lands after seq 2 (indexes never move).
      expect(again).toEqual([
        { index: 0, messageId: messageIds[0] },
        { index: 2, messageId: messageIds[1] },
        { index: 3, messageId: messageIds[3] },
        { index: 1, messageId: messageIds[2] },
      ]);
      expect(await lastLogEntry(db, a.threadId)).toEqual({
        index: 3,
        messageId: messageIds[3],
        seq: 3,
      });
      expect(await logEntryAt(db, a.threadId, 2)).toEqual({
        index: 2,
        messageId: messageIds[1],
        seq: 1,
      });
      expect(await logEntryAt(db, a.threadId, 9)).toBeNull();
      expect((await logEntriesByIndex(db, a.threadId, [3, 0])).map((entry) => entry.index)).toEqual(
        [0, 3],
      );
      expect(await logEntryForMessage(db, messageIds[3]!)).toEqual({
        threadId: a.threadId,
        index: 3,
        messageId: messageIds[3],
        seq: 3,
      });
    }));

  it("rejects a message from another thread", () =>
    asA(async () => {
      await expect(
        assignLogEntries(db, {
          threadId: b.threadId,
          spaceId: a.spaceId,
          messageIds: [messageIds[4]!],
        }),
      ).rejects.toThrow(/not all in thread/);
    }));

  it("appends concurrent assignments without a gap or a repeat", () =>
    asA(async () => {
      await Promise.all([
        assignLogEntries(db, {
          threadId: a.threadId,
          spaceId: a.spaceId,
          messageIds: [messageIds[4]!],
        }),
        assignLogEntries(db, {
          threadId: a.threadId,
          spaceId: a.spaceId,
          messageIds: [messageIds[4]!],
        }),
      ]);
      const entries = await logEntriesByIndex(db, a.threadId, [0, 1, 2, 3, 4]);
      expect(entries.map((entry) => entry.index)).toEqual([0, 1, 2, 3, 4]);
    }));

  it("stores a node once, sealed at rest, and never overwrites it", () =>
    asA(async () => {
      const stored = await insertLogNode(db, { ...node(0, 0, "the secret plan"), attempts: 2 });
      expect(stored).toEqual({
        level: 0,
        index: 0,
        content: "the secret plan",
        size: 15,
        attempts: 2,
      });

      const duplicate = await insertLogNode(db, node(0, 0, "something else"));
      expect(duplicate.content).toBe("the secret plan");
      expect(duplicate.attempts).toBe(2);

      const [raw] = await db.$queryRaw<Array<{ content: string; size: number }>>`
        SELECT content, size FROM chat_log_nodes WHERE "threadId" = ${a.threadId} AND level = 0 AND "index" = 0`;
      expect(raw!.content.startsWith("rkz1:")).toBe(true);
      expect(raw!.content).not.toContain("secret");
      expect(raw!.size).toBe(15);

      const read = await readLogNodes(db, a.threadId, [
        { level: 0, index: 0 },
        { level: 0, index: 7 },
      ]);
      expect([...read]).toEqual([["0:0", { content: "the secret plan", size: 15 }]]);
    }));

  it("lists the leaves with no node and the merges that are ready", () =>
    asA(async () => {
      // Entries 0..4 exist; leaf 0 is built.
      for (const index of [1, 3]) await insertLogNode(db, node(0, index));
      expect(await unbuiltLeafIndexes(db, a.threadId, { limit: 10 })).toEqual([2, 4]);
      expect(await unbuiltLeafIndexes(db, a.threadId, { limit: 1 })).toEqual([2]);
      expect(await unbuiltLeafIndexes(db, a.threadId, { limit: 10, fromIndex: 3 })).toEqual([4]);

      // Leaf 2 is missing, so only the pair (0, 1) is ready.
      expect(await readyMerges(db, a.threadId, { limit: 10 })).toEqual([{ level: 1, index: 0 }]);

      await insertLogNode(db, node(0, 2));
      await insertLogNode(db, node(1, 0));
      expect(await readyMerges(db, a.threadId, { limit: 10 })).toEqual([{ level: 1, index: 1 }]);
      // A parent is looked at while it covers a message at or after the frontier.
      const ready = (leavesBuiltThrough: number) =>
        readyMerges(db, a.threadId, { limit: 10, leavesBuiltThrough });
      expect(await ready(3)).toEqual([{ level: 1, index: 1 }]);
      expect(await ready(4)).toEqual([]);

      await insertLogNode(db, node(1, 1));
      expect(await readyMerges(db, a.threadId, { limit: 10 })).toEqual([{ level: 2, index: 0 }]);
      expect(await ready(3)).toEqual([{ level: 2, index: 0 }]);
      expect(await ready(4)).toEqual([]);
      expect(await unbuiltLeafIndexes(db, a.threadId, { limit: 10 })).toEqual([4]);
    }));

  it("saves the view only over the version it read", () =>
    asA(async () => {
      expect(await loadLogView(db, a.threadId)).toBeNull();
      const save = (leafCount: number) => ({
        threadId: a.threadId,
        spaceId: a.spaceId,
        view: {
          leafCount,
          lines: [
            [1, 0],
            [0, 2],
          ] as Array<[number, number]>,
          shrinking: false,
        },
        compaction: { lines: [[2, 0]] as Array<[number, number]>, shrinking: true },
        viewBytes: 120,
        leavesBuiltThrough: leafCount - 1,
      });

      expect(await readLeavesBuiltThrough(db, a.threadId)).toBe(0);
      expect(await saveLogView(db, save(3), null)).toBe(true);
      // A second writer that also found no view loses.
      expect(await saveLogView(db, save(4), null)).toBe(false);
      const first = await loadLogView(db, a.threadId);
      expect(first).toEqual({
        version: 1,
        view: {
          leafCount: 3,
          lines: [
            [1, 0],
            [0, 2],
          ],
          shrinking: false,
        },
        compaction: { lines: [[2, 0]], shrinking: true },
        viewBytes: 120,
        leavesBuiltThrough: 2,
      });
      expect(await readLeavesBuiltThrough(db, a.threadId)).toBe(2);

      expect(await saveLogView(db, save(5), 1)).toBe(true);
      expect(await saveLogView(db, save(6), 1)).toBe(false);
      expect(await loadLogView(db, a.threadId)).toMatchObject({
        version: 2,
        view: { leafCount: 5 },
        leavesBuiltThrough: 4,
      });
    }));

  it("rejects a stored view that is not a list of node references", () =>
    asA(async () => {
      await db.$executeRaw`UPDATE chat_log_views SET lines = '{"bad":true}'::jsonb WHERE "threadId" = ${a.threadId}`;
      await expect(loadLogView(db, a.threadId)).rejects.toThrow(/does not match its schema/);
    }));

  it("shows another space nothing and refuses its writes", () =>
    asB(async () => {
      expect(await lastLogEntry(db, a.threadId)).toBeNull();
      expect(await logEntryForMessage(db, messageIds[0]!)).toBeNull();
      expect(await readLogNodes(db, a.threadId, [{ level: 0, index: 0 }])).toEqual(new Map());
      expect(await unbuiltLeafIndexes(db, a.threadId, { limit: 10 })).toEqual([]);
      expect(await readyMerges(db, a.threadId, { limit: 10 })).toEqual([]);
      expect(await loadLogView(db, a.threadId).catch(() => null)).toBeNull();
      await expect(insertLogNode(db, node(5, 0))).rejects.toThrow();
    }));
});
