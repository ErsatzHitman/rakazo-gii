import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  BackgroundJob,
  JobPublisher,
} from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { createDb, runAsSystem, runAsTenant, withLease } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { OptChatDeps } from "./summary-requests.js";
import {
  enqueueThreadLogSummary,
  ensureThreadLogSummarized,
  requestThreadLogSummary,
  summarizePass,
  summarizeThreadLog,
} from "./summary-requests.js";
import { loadThreadLogView } from "./thread-log-view.js";
import { renderTurnView } from "./turn-view.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("conversation log summarizer (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `sum-org-${suffix}`;
  const userId = `sum-user-${suffix}`;
  const spaceId = `sum-space-${suffix}`;
  const botId = `sum-bot-${suffix}`;
  const threadId = `sum-thread-${suffix}`;
  const longText = `Remember the launch plan: ${"details ".repeat(100)}`;
  const specialistCard = (status: "running" | "completed", result?: string) => [
    {
      kind: "subagent",
      agentId: "agent-1",
      name: "Scout",
      task: "Find prices",
      status,
      ...(result ? { result } : {}),
    },
  ];
  const toolHistory = JSON.stringify({
    steps: [{ tool: "web_search", calls: [{ arguments: '{"q":"prices"}', result: "3 hits" }] }],
  });
  const asOwner = <T>(fn: () => Promise<T>) => runAsTenant({ spaceId, userId }, fn);

  let handle: ReturnType<typeof createDb>;
  let db: PrismaClient;
  let deps: OptChatDeps;
  let cardMessageId = "";
  const summarized: string[] = [];
  const jobs = {
    enqueue: vi.fn(async (_job: BackgroundJob) => undefined),
    enqueueIn: vi.fn(),
    enqueueManyIn: vi.fn(),
    cancelIn: vi.fn(),
    cancel: vi.fn(async (_key: string) => undefined),
    close: vi.fn(),
  } satisfies JobPublisher;

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      handle = createDb(databaseUrl!, { encryptContent: true });
      db = handle.prisma;
      await db.organization.create({
        data: { id: organizationId, name: "Sum", slug: organizationId, createdAt: new Date() },
      });
      await db.user.create({
        data: { id: userId, name: userId, email: `${userId}@rakazo.test`, emailVerified: true },
      });
      await db.space.create({ data: { id: spaceId, organizationId, name: "Sum" } });
      await db.bot.create({
        data: { id: botId, spaceId, userId, name: "Ada", color: "ink", kind: "chief" },
      });
      await db.thread.create({ data: { id: threadId, spaceId, userId, botId } });
      const messages = [
        { role: "user", blocks: [{ kind: "text", text: "hello there" }] },
        {
          role: "bot",
          botId,
          blocks: [
            { kind: "text", text: "Checking" },
            { kind: "steps", steps: [{ label: "Web search", count: 1 }] },
            { kind: "text", text: "Found three" },
          ],
          toolHistory,
        },
        { role: "user", blocks: [{ kind: "text", text: longText }] },
        { role: "bot", botId, blocks: specialistCard("running") },
        { role: "user", blocks: [{ kind: "text", text: "and then?" }] },
      ];
      for (const [seq, message] of messages.entries()) {
        const row = await db.message.create({ data: { threadId, seq, ...message } });
        if (seq === 3) cardMessageId = row.id;
      }
      await db.thread.update({
        where: { id: threadId },
        data: { nextMessageSeq: messages.length },
      });

      const runtime = {
        describe: () => ({ capabilities: { compaction: true } }),
        run: async function* (request: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
          summarized.push(request.prompt);
          yield { type: "done", text: "user: asked to remember the launch plan" };
        },
        abort: async () => undefined,
      } as unknown as AgentRuntime;
      deps = {
        prisma: db,
        runtime,
        jobs,
        resolveModel: async () => ({ provider: "fixture", id: "small" }),
      };
    }),
  );

  afterAll(async () => {
    await runAsSystem("test cleanup", async () => {
      await db.organization.delete({ where: { id: organizationId } });
      await db.user.delete({ where: { id: userId } });
    });
    await handle.pool.end();
  });

  it("gives every message its leaf, builds the nodes, and saves the view", async () => {
    await asOwner(() => summarizeThreadLog(deps, threadId));

    const { entries, nodes, view } = await runAsSystem("read the log", async () => ({
      entries: await db.chatLogEntry.findMany({ where: { threadId }, orderBy: { index: "asc" } }),
      nodes: await db.chatLogNode.findMany({
        where: { threadId },
        orderBy: [{ level: "asc" }, { index: "asc" }],
      }),
      view: await db.chatLogView.findUniqueOrThrow({ where: { threadId } }),
    }));
    expect(entries.map((entry) => entry.index)).toEqual([0, 1, 2, 3, 4]);
    const leaves = nodes.filter((node) => node.level === 0);
    // The specialist's card still works: its leaf is built once the card settles.
    expect(leaves.map((node) => node.index)).toEqual([0, 1, 2, 4]);
    expect(leaves[0]?.content).toBe("user: hello there");
    // What the tools were sent and returned is never in a leaf: every member reads it.
    expect(leaves[1]?.content).toContain("agent: Checking");
    expect(leaves[1]?.content).toContain("Found three");
    expect(leaves[1]?.content).not.toContain("3 hits");
    expect(leaves[2]).toMatchObject({
      content: "user: asked to remember the launch plan",
      lengthTries: 1,
    });
    expect(summarized).toHaveLength(1);
    expect(summarized[0]).toContain("Compaction: compress message 2");
    expect(nodes.find((node) => node.level === 1 && node.index === 0)?.content).toBe(
      `${leaves[0]?.content}\n${leaves[1]?.content}`,
    );
    expect(view.leafCount).toBe(5);
    expect(view.version).toBeGreaterThan(0);
    // Work is looked for from the specialist's leaf on, the first one not built.
    expect(view.leavesBuiltThrough).toBe(3);
  });

  it("loads the saved view with the text of its built lines", async () => {
    const view = await asOwner(() => loadThreadLogView(db, threadId));

    expect(view?.leafCount).toBe(5);
    expect(view?.render()).toContain("0+1|user: hello there\n");
    expect(view?.render()).toContain("3+1|(not summarized yet: zoom it)\n");
    expect(view?.render()).toContain("4+1|user: and then?\n");
  });

  it("waits only for the leaves before the boundary, not for a specialist still working", async () => {
    const result = await asOwner(() =>
      ensureThreadLogSummarized(deps, threadId, {
        beforeMessageSeq: 4,
        deadline: Date.now() + 5_000,
      }),
    );
    expect(result).toEqual({ complete: true });
  });

  it("builds the specialist's leaf once its card settles, and never rebuilds a node", async () => {
    await runAsSystem("settle the card", () =>
      db.message.update({
        where: { id: cardMessageId },
        data: { blocks: specialistCard("completed", "Cheapest is 9") },
      }),
    );
    const before = summarized.length;

    await asOwner(() => summarizeThreadLog(deps, threadId));

    const view = await asOwner(() => loadThreadLogView(db, threadId));
    expect(view?.render()).toContain("3+1|work: [Scout] report: Cheapest is 9\n");
    expect(view?.render()).toContain("0+1|user: hello there\n");
    expect(summarized).toHaveLength(before);
    expect(
      (
        await runAsSystem("read the frontier", () =>
          db.chatLogView.findUniqueOrThrow({ where: { threadId } }),
        )
      ).leavesBuiltThrough,
    ).toBe(5);
  });

  it("has no log for a thread that is not the Chief of Staff's", async () => {
    const otherBotId = `${botId}-other`;
    const otherThreadId = `${threadId}-other`;
    await runAsSystem("another bot", async () => {
      await db.bot.create({
        data: { id: otherBotId, spaceId, userId, name: "Bo", color: "ink" },
      });
      await db.thread.create({ data: { id: otherThreadId, spaceId, userId, botId: otherBotId } });
    });
    jobs.enqueue.mockClear();

    expect(await asOwner(() => summarizePass(deps, otherThreadId))).toEqual({ status: "skipped" });
    await asOwner(() => requestThreadLogSummary(deps, otherThreadId, userId));
    await asOwner(() => enqueueThreadLogSummary({ prisma: db, jobs }, otherThreadId, userId));
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });

  it("credits each message to who wrote it when the Chief of Staff's chat is shared", async () => {
    const colleagueId = `${userId}-colleague`;
    await runAsSystem("a second member", async () => {
      await db.member.create({
        data: {
          id: `${userId}-org`,
          organizationId,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
      });
      await db.spaceMember.create({
        data: {
          id: `${userId}-space`,
          spaceId,
          organizationId,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
      });
      await db.user.create({
        data: {
          id: colleagueId,
          name: "Ana Lopez",
          email: `${colleagueId}@rakazo.test`,
          emailVerified: true,
        },
      });
      await db.member.create({
        data: {
          id: `${colleagueId}-org`,
          organizationId,
          userId: colleagueId,
          role: "member",
          createdAt: new Date(),
        },
      });
      await db.spaceMember.create({
        data: {
          id: `${colleagueId}-space`,
          spaceId,
          organizationId,
          userId: colleagueId,
          role: "member",
          createdAt: new Date(),
        },
      });
      await db.message.create({
        data: {
          threadId,
          seq: 5,
          role: "user",
          authorUserId: colleagueId,
          blocks: [{ kind: "text", text: "my turn" }],
        },
      });
      await db.thread.update({ where: { id: threadId }, data: { nextMessageSeq: 6 } });
    });

    await asOwner(() => summarizeThreadLog(deps, threadId, { requesterId: colleagueId }));

    const view = await asOwner(() => loadThreadLogView(db, threadId));
    expect(view?.render()).toMatch(/5\+1\|user \(Ana[^)]*\): my turn\n/);
  });

  it("does not run beside another holder of the thread's lease", async () => {
    const outcome = await asOwner(() =>
      withLease(db, `optchat:${threadId}`, { ttlMs: 30_000 }, () => summarizePass(deps, threadId)),
    );
    expect(outcome).toEqual({ status: "held" });
  });

  it("queues the backup job, runs a pass, and cancels the job when it ends cleanly", async () => {
    jobs.enqueue.mockClear();
    await asOwner(() => requestThreadLogSummary(deps, threadId, userId));

    expect(jobs.enqueue).toHaveBeenCalledTimes(1);
    const job = jobs.enqueue.mock.calls[0]?.[0];
    expect(job).toMatchObject({
      name: "optchat.summarize",
      payload: { threadId, userId },
      replaceKey: `optchat.summarize:${threadId}`,
    });
    expect(job?.availableAt?.getTime()).toBeGreaterThan(Date.now());
    expect(jobs.cancel).toHaveBeenCalledWith(`optchat.summarize:${threadId}`);
  });

  it("reads a turn's view after one leaf call, with no merge and none for the turn's own message", async () => {
    const nodeAt = (level: number, index: number) =>
      runAsSystem("read a node", () =>
        db.chatLogNode.findFirst({ where: { threadId, level, index } }),
      );
    await runAsSystem("a long reply and the next turn", async () => {
      await db.message.createMany({
        data: [
          { threadId, seq: 6, role: "user", blocks: [{ kind: "text", text: "short" }] },
          { threadId, seq: 7, role: "bot", botId, blocks: [{ kind: "text", text: longText }] },
          { threadId, seq: 8, role: "user", blocks: [{ kind: "text", text: longText }] },
        ],
      });
      await db.thread.update({ where: { id: threadId }, data: { nextMessageSeq: 9 } });
    });
    const before = summarized.length;

    const turn = await asOwner(() =>
      renderTurnView(deps, threadId, { beforeMessageSeq: 8, requesterId: userId }),
    );

    expect(turn.complete).toBe(true);
    expect(summarized).toHaveLength(before + 1);
    expect(await nodeAt(0, 7)).not.toBeNull();
    expect(await nodeAt(0, 8)).toBeNull();
    expect(await nodeAt(1, 3)).toBeNull();

    await asOwner(() => summarizeThreadLog(deps, threadId));

    expect(await nodeAt(1, 3)).not.toBeNull();
    expect(
      (
        await asOwner(() =>
          renderTurnView(deps, threadId, { beforeMessageSeq: 8, requesterId: userId }),
        )
      ).text,
    ).toBe(turn.text);
  });
});
