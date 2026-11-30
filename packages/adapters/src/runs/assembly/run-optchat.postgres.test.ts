import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  JobPublisher,
} from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { createDb, loadRunHistoryMessages, runAsSystem, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { summarizeThreadLog } from "../../optchat/summary-requests.js";
import { renderTurnView } from "../../optchat/turn-view.js";
import { dateOfMessage, prismaThreadLogReader, zoomLog } from "../../optchat/zoom.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { readThreadHistory } from "./run-assembly-history.js";
import type { RunRecords } from "./run-assembly-records.js";
import { loadOptChatView, optchatHistory } from "./run-optchat.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("a run's view of its conversation (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `view-org-${suffix}`;
  const userId = `view-user-${suffix}`;
  const spaceId = `view-space-${suffix}`;
  const botId = `view-bot-${suffix}`;
  const threadId = `view-thread-${suffix}`;
  const helperThreadId = `view-helper-thread-${suffix}`;
  const asOwner = <T>(fn: () => Promise<T>) => runAsTenant({ spaceId, userId }, fn);
  const text = (value: string) => [{ kind: "text", text: value }];

  let handle: ReturnType<typeof createDb>;
  let db: PrismaClient;
  let deps: Parameters<typeof renderTurnView>[0];
  const ids: string[] = [];
  const summaries: string[] = [];

  const addMessage = async (
    seq: number,
    role: "user" | "bot",
    blocks: object[],
    extra: { threadId?: string; botId?: string | null; runId?: string; toolHistory?: string } = {},
  ) => {
    const row = await db.message.create({
      data: {
        threadId: extra.threadId ?? threadId,
        seq,
        role,
        blocks,
        ...(role === "bot" ? { botId } : {}),
        ...(extra.runId ? { runId: extra.runId } : {}),
        ...(extra.toolHistory ? { toolHistory: extra.toolHistory } : {}),
      },
    });
    ids[seq] = row.id;
    await db.thread.update({
      where: { id: extra.threadId ?? threadId },
      data: { nextMessageSeq: seq + 1 },
    });
    return row;
  };

  const hold = (run: Record<string, unknown>) =>
    ({
      deps: { ...deps, secrets: [] },
      run: { id: "run-1", userId, spaceId, botId, threadId, ...run },
      secrets: [],
    }) as unknown as RunHold;

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      handle = createDb(databaseUrl!, { encryptContent: true });
      db = handle.prisma;
      await db.organization.create({
        data: { id: organizationId, name: "View", slug: organizationId, createdAt: new Date() },
      });
      await db.user.create({
        data: { id: userId, name: userId, email: `${userId}@rakazo.test`, emailVerified: true },
      });
      await db.space.create({ data: { id: spaceId, organizationId, name: "View" } });
      await db.member.create({
        data: {
          id: `view-org-member-${suffix}`,
          organizationId,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
      });
      await db.spaceMember.create({
        data: {
          id: `view-member-${suffix}`,
          spaceId,
          organizationId,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
      });
      await db.bot.create({
        data: { id: botId, spaceId, userId, name: "Chief", color: "ink", kind: "chief" },
      });
      await db.thread.create({ data: { id: threadId, spaceId, userId, botId } });
      await db.thread.create({ data: { id: helperThreadId, spaceId, userId, helperBotId: botId } });
      await addMessage(0, "user", text("Plan the launch"));
      await addMessage(1, "bot", text("Drafting the plan"));
      await addMessage(2, "user", text("Add pricing"));
      await addMessage(3, "bot", [
        {
          kind: "subagent",
          agentId: "a1",
          name: "Scout",
          task: "Find prices",
          status: "completed",
          result: "9 dollars",
        },
      ]);
      await addMessage(4, "bot", text("Pricing added"));
      await addMessage(5, "user", text("What about the logo?"));
      const task = await db.task.create({
        data: {
          spaceId,
          botId,
          threadId: helperThreadId,
          userId,
          prompt: "Find prices",
          status: "completed",
        },
      });
      const helperRun = await db.run.create({
        data: {
          spaceId,
          botId,
          threadId: helperThreadId,
          taskId: task.id,
          userId,
          status: "completed",
          trigger: "helper",
          sourceMessageId: ids[3],
        },
      });
      await addMessage(0, "user", text("Search the web for prices"), { threadId: helperThreadId });
      await addMessage(
        1,
        "bot",
        [
          { kind: "steps", steps: [{ label: "Web search", count: 1 }] },
          ...text("Found three prices"),
        ],
        {
          threadId: helperThreadId,
          runId: helperRun.id,
          toolHistory: JSON.stringify({
            steps: [
              { tool: "web_search", calls: [{ arguments: '{"q":"prices"}', result: "3 hits" }] },
            ],
          }),
        },
      );
      const runtime = {
        describe: () => ({ capabilities: { compaction: true } }),
        run: async function* (request: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
          summaries.push(request.prompt);
          yield { type: "done", text: "a summary line" };
        },
        abort: async () => undefined,
      } as unknown as AgentRuntime;
      const jobs = {
        enqueue: vi.fn(async () => undefined),
        enqueueIn: vi.fn(),
        enqueueManyIn: vi.fn(),
        cancelIn: vi.fn(),
        cancel: vi.fn(async () => undefined),
        close: vi.fn(),
      } satisfies JobPublisher;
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

  const lines = (view: string | undefined) =>
    (view ?? "").split("\n").filter((line) => /^\d+\+\d+\|/.test(line));

  it("tells the conversation up to the turn's own message, and nothing from it on", async () => {
    const view = await asOwner(() =>
      renderTurnView(deps, threadId, { beforeMessageSeq: 5, requesterId: userId }),
    );

    expect(view.complete).toBe(true);
    expect(view.boundaryLeaf).toBe(5);
    expect(lines(view.text)).toEqual([
      "0+1|user: Plan the launch",
      "1+1|agent: Drafting the plan",
      "2+1|user: Add pricing",
      "3+1|work: [Scout] report: 9 dollars",
      "4+1|agent: Pricing added",
    ]);
    expect(view.text).not.toContain("logo");
  });

  it("is the same text with more lines after it for the next turn, until lines merge", async () => {
    const before = await asOwner(() =>
      renderTurnView(deps, threadId, { beforeMessageSeq: 5, requesterId: userId }),
    );
    await runAsSystem("the turn ends", async () => {
      await addMessage(6, "bot", text("Two options"));
      await addMessage(7, "user", text("Take the first"));
    });

    const after = await asOwner(() =>
      renderTurnView(deps, threadId, { beforeMessageSeq: 7, requesterId: userId }),
    );

    const closing = "</chat>";
    expect(after.text?.startsWith(before.text!.slice(0, -closing.length))).toBe(true);
    expect(lines(after.text).slice(-2)).toEqual([
      "5+1|user: What about the logo?",
      "6+1|agent: Two options",
    ]);
  });

  it("opens a line the turn's boundary falls inside into the lines it was made of", async () => {
    const view = await asOwner(() =>
      renderTurnView(deps, threadId, { beforeMessageSeq: 3, requesterId: userId }),
    );
    expect(view.boundaryLeaf).toBe(3);
    expect(lines(view.text)).toEqual([
      "0+1|user: Plan the launch",
      "1+1|agent: Drafting the plan",
      "2+1|user: Add pricing",
    ]);
  });

  it("gives the turn exactly one pinned entry of history, and the chief nothing else", async () => {
    const run = { id: "run-2", trigger: "user", sourceMessageId: ids[7] };
    const messages = await asOwner(() =>
      loadRunHistoryMessages(db, { ...run, userId, botId, threadId }, 200),
    );
    const thread = await asOwner(() =>
      db.thread.findUniqueOrThrow({
        where: { id: threadId },
        include: { space: { select: { _count: { select: { memberships: true } } } } },
      }),
    );
    const records = {
      bot: { id: botId },
      historyReach: "all",
      messages,
      nonOwnerChatRun: false,
      optchat: { role: "chief", threadId },
      replaysToolHistory: true,
      thread,
    } as unknown as RunRecords;

    const history = await asOwner(() => readThreadHistory(hold(run), { records }));

    expect(history.compactedHistory.history).toEqual([]);
    const entries = optchatHistory(threadId, history.memory?.view.text, []);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: `optchat-view:${threadId}`,
      role: "user",
      pinned: true,
    });
    expect(lines(entries[0]?.content)).toHaveLength(7);
    expect(entries[0]?.content).toMatch(/^<chat>\n[\s\S]*<\/chat>$/);
    expect(entries[0]?.content).not.toContain("Take the first");
  });

  it("gives a specialist its parent's conversation up to the card that started it", async () => {
    const view = await asOwner(() =>
      loadOptChatView(
        hold({ trigger: "helper", sourceMessageId: ids[3], threadId: helperThreadId }),
        { role: "specialist", threadId, cardMessageId: ids[3]! },
        { messages: [], nextMessageSeq: 8 },
      ),
    );
    expect(lines(view.text)).toEqual([
      "0+1|user: Plan the launch",
      "1+1|agent: Drafting the plan",
      "2+1|user: Add pricing",
    ]);
    expect(view.limit).toEqual({ leaf: 3, seq: 3 });
  });

  it("keeps a specialist's reading inside what it was told, however zoom is asked", async () => {
    const reader = prismaThreadLogReader(db, { id: threadId, spaceId, botId, userId });
    const scope = { leafLimit: 3, seqLimit: 3, toolCalls: true };
    const read = (input: Parameters<typeof zoomLog>[2]) =>
      asOwner(() => zoomLog(reader, scope, input));

    expect(await read({ id: 2, n: 1 })).toMatchObject({ result: { text: "user: Add pricing" } });
    expect(await read({ id: 3, n: 1 })).toHaveProperty("error");
    expect(await read({ id: 0, n: 8 })).toHaveProperty("error");
    // The specialist's own card is not before its limit: no one can read it through its name.
    expect(await read({ agent: "Scout" })).toEqual({
      error: expect.stringContaining("No specialist"),
    });
  });

  it("opens lines and messages of the whole conversation for the chief, and a specialist's chat by name", async () => {
    const reader = prismaThreadLogReader(db, { id: threadId, spaceId, botId, userId });
    const scope = { toolCalls: true };
    const read = (input: Parameters<typeof zoomLog>[2]) =>
      asOwner(() => zoomLog(reader, scope, input));

    expect(await read({ id: 0, n: 2 })).toEqual({
      result: { id: 0, n: 2, lines: ["0+1|user: Plan the launch", "1+1|agent: Drafting the plan"] },
    });
    expect(await read({ agent: "scout" })).toEqual({
      result: {
        agent: "scout",
        text: 'user: Search the web for prices\n\ntool: web_search({"q":"prices"})\necho: 3 hits\nagent: Found three prices',
        page: 0,
        pages: 1,
      },
    });
    // Another member of the space reads the same chat without the tool calls of a turn they did not start.
    const colleague = prismaThreadLogReader(db, { id: threadId, spaceId, botId, userId: "other" });
    const theirs = (await asOwner(() => zoomLog(colleague, scope, { agent: "scout" }))) as {
      result: { text: string };
    };
    expect(theirs.result.text).toContain("Found three prices");
    expect(theirs.result.text).not.toContain("3 hits");
    expect(theirs.result.text).not.toContain("web_search");
    expect(await asOwner(() => dateOfMessage(reader, {}, 7, "UTC"))).toMatchObject({ id: 7 });
    expect(await asOwner(() => dateOfMessage(reader, {}, 8, "UTC"))).toHaveProperty("error");
  });

  it("builds every leaf once, whatever the number of turns that read it", async () => {
    const built = summaries.length;
    await asOwner(() => summarizeThreadLog(deps, threadId));
    expect(summaries).toHaveLength(built);
  });
});
