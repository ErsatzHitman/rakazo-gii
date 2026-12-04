import { randomUUID } from "node:crypto";
import type { BackgroundJob, JobPublisher } from "@rakazo/adapter-kit";
import { routineJobKey } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEvent,
  asSystem,
  CHIEF_KIND,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunExecutor } from "../runs/executor/executor.js";
import { wakeTools } from "../runs/tools/run-tools-wake.js";
import { listSchedulesFromTool } from "../tools/schedule-tools.js";
import {
  applyPrepUpkeep,
  cancelPrepTask,
  cancelUpcoming,
  deleteStaleTasks,
  listPrepTasks,
  listUpcoming,
  MAX_OPEN_TASKS,
  setPrepTask,
  TaskNotFoundError,
  TaskRunningError,
} from "./chief-tasks.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;

describePostgres("the Chief's own task list (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string; threadId: string };
  let member: { userId: string };
  const addresses = [`tasks-${randomUUID()}@rakazo.test`, `tasks-${randomUUID()}@rakazo.test`];
  const queued: BackgroundJob[] = [];
  const cancelled: string[] = [];
  let failEnqueue = false;
  const transactions = new Set<unknown>();
  const publishSpaceChange = vi.fn(async () => undefined);
  const jobs = {
    enqueueIn: async (tx: unknown, job: BackgroundJob) => {
      if (failEnqueue) throw new Error("queue down");
      transactions.add(tx);
      queued.push(job);
    },
    cancelIn: async (tx: unknown, key: string) => {
      transactions.add(tx);
      cancelled.push(key);
    },
    enqueue: async (job: BackgroundJob) => {
      queued.push(job);
    },
    cancel: async () => undefined,
    close: async () => undefined,
  } as unknown as JobPublisher;
  const deps = () => ({ prisma: system, jobs, events: { publishSpaceChange } });
  const base = () => ({
    spaceId: owner.spaceId,
    botId: owner.botId,
    userId: owner.userId,
    threadId: owner.threadId,
    timeZone: "UTC",
  });
  const mine = () => ({ spaceId: owner.spaceId, userId: owner.userId, botId: owner.botId });
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
  const taskRow = (eventId: string, userId = owner.userId) =>
    system.routine.findFirst({ where: { userId, botId: owner.botId, taskKey: `prep:${eventId}` } });

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provision = (address: string) =>
      runAsSystem("chief tasks fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "email", address }),
      );
    const first = await provision(addresses[0]!);
    const second = await provision(addresses[1]!);
    owner = first!;
    member = second!;
    await system.bot.update({ where: { id: owner.botId }, data: { kind: CHIEF_KIND } });
  });
  beforeEach(async () => {
    await system.routine.deleteMany({ where: { botId: owner.botId } });
  });
  afterAll(async () => {
    if (owner) {
      await system.routine.deleteMany({ where: { botId: owner.botId } });
      await system.messagingIdentity.deleteMany({ where: { address: { in: addresses } } });
      await system.organization.deleteMany({ where: { id: { in: [owner.spaceId] } } });
      await system.user.deleteMany({ where: { id: { in: [owner.userId, member.userId] } } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("keeps one task per event: setting it again moves it, and it stays out of the routine list", async () => {
    const first = await setPrepTask(deps(), {
      ...base(),
      eventId: "ev-1",
      start: inMinutes(120),
      minutesBefore: 15,
    });
    expect(first).toMatchObject({ name: expect.stringMatching(/^Prepare for the .* meeting$/) });
    const later = inMinutes(180);
    await setPrepTask(deps(), { ...base(), eventId: "ev-1", start: later, minutesBefore: 30 });

    const rows = await system.routine.findMany({ where: { botId: owner.botId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      taskKey: "prep:ev-1",
      crons: ["@once"],
      active: true,
      inChat: false,
      endsAt: later,
    });
    expect(rows[0]?.nextRunAt?.getTime()).toBe(later.getTime() - 30 * MINUTE);
    expect(rows[0]?.name).not.toContain("ev-1");
    expect(queued.at(-1)).toMatchObject({
      name: "routine.wakeup",
      replaceKey: routineJobKey(rows[0]!.id),
      availableAt: rows[0]!.nextRunAt,
    });
    // The owner's routine list and the Chief's schedule tools never show it.
    await expect(
      listSchedulesFromTool(deps(), { spaceId: owner.spaceId, botId: owner.botId }),
    ).resolves.toMatchObject({ routines: [] });
    await expect(listUpcoming(deps(), mine())).resolves.toEqual([
      { id: rows[0]!.id, name: rows[0]!.name, runAt: rows[0]!.nextRunAt!.toISOString() },
    ]);
    await expect(listPrepTasks(deps(), mine())).resolves.toEqual([
      { eventId: "ev-1", runAt: rows[0]!.nextRunAt!.toISOString(), name: rows[0]!.name },
    ]);
  });

  it("gives each member their own task for the same event, and cancels only the caller's", async () => {
    await setPrepTask(deps(), {
      ...base(),
      eventId: "ev-1",
      start: inMinutes(120),
      minutesBefore: 15,
    });
    await setPrepTask(deps(), {
      ...base(),
      userId: member.userId,
      eventId: "ev-1",
      start: inMinutes(120),
      minutesBefore: 15,
    });
    expect(await system.routine.count({ where: { taskKey: "prep:ev-1" } })).toBe(2);
    const mine = await taskRow("ev-1");
    cancelled.length = 0;
    await expect(cancelPrepTask(deps(), { ...base(), eventId: "ev-1" })).resolves.toEqual({
      cancelled: true,
    });
    expect(cancelled).toEqual([routineJobKey(mine!.id)]);
    expect(await taskRow("ev-1")).toBeNull();
    expect(await taskRow("ev-1", member.userId)).not.toBeNull();
    await expect(cancelPrepTask(deps(), { ...base(), eventId: "ev-1" })).resolves.toEqual({
      cancelled: false,
    });
    await cancelPrepTask(deps(), { ...base(), userId: member.userId, eventId: "ev-1" });
  });

  it("leaves no task behind when its wake-up job cannot be written", async () => {
    failEnqueue = true;
    await expect(
      setPrepTask(deps(), {
        ...base(),
        eventId: "ev-lost",
        start: inMinutes(60),
        minutesBefore: 15,
      }),
    ).rejects.toThrow("queue down");
    failEnqueue = false;
    expect(await taskRow("ev-lost")).toBeNull();
  });

  it("wakes soon when the lead has already passed, and refuses an event that is too near or too far", async () => {
    const start = inMinutes(10);
    await setPrepTask(deps(), { ...base(), eventId: "ev-soon", start, minutesBefore: 15 });
    const row = await taskRow("ev-soon");
    expect(row!.nextRunAt!.getTime() - Date.now()).toBeLessThan(10_000);
    expect(row!.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    expect(row!.endsAt).toEqual(start);
    await expect(
      setPrepTask(deps(), {
        ...base(),
        eventId: "ev-now",
        start: inMinutes(0.5),
        minutesBefore: 0,
      }),
    ).resolves.toEqual({ error: expect.stringContaining("under a minute") });
    await expect(
      setPrepTask(deps(), {
        ...base(),
        eventId: "ev-far",
        start: inMinutes(32 * 24 * 60),
        minutesBefore: 15,
      }),
    ).resolves.toEqual({ error: expect.stringContaining("31 days") });
    await cancelPrepTask(deps(), { ...base(), eventId: "ev-soon" });
  });

  it("refuses a 51st task but still moves an existing one", async () => {
    for (let index = 0; index < MAX_OPEN_TASKS; index += 1)
      await system.routine.create({
        data: {
          spaceId: owner.spaceId,
          botId: owner.botId,
          userId: owner.userId,
          name: "Prepare",
          prompt: "p",
          crons: ["@once"],
          active: true,
          nextRunAt: inMinutes(60 + index),
          taskKey: `prep:fill-${index}`,
        },
      });
    await expect(
      setPrepTask(deps(), {
        ...base(),
        eventId: "ev-extra",
        start: inMinutes(90),
        minutesBefore: 15,
      }),
    ).resolves.toEqual({ error: expect.stringContaining(`${MAX_OPEN_TASKS} tasks`) });
    await expect(
      setPrepTask(deps(), {
        ...base(),
        eventId: "fill-3",
        start: inMinutes(200),
        minutesBefore: 15,
      }),
    ).resolves.toMatchObject({ eventId: "fill-3" });
    await system.routine.deleteMany({ where: { botId: owner.botId } });
  });

  it("answers Coming up cancels for the owner only, and never while the task is running", async () => {
    await setPrepTask(deps(), {
      ...base(),
      eventId: "ev-up",
      start: inMinutes(60),
      minutesBefore: 15,
    });
    const row = (await taskRow("ev-up"))!;
    await expect(
      cancelUpcoming(deps(), { id: row.id, userId: member.userId, botId: owner.botId }),
    ).rejects.toBeInstanceOf(TaskNotFoundError);
    const run = await system.run.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        threadId: owner.threadId,
        userId: owner.userId,
        taskId: (
          await system.task.create({
            data: {
              spaceId: owner.spaceId,
              botId: owner.botId,
              userId: owner.userId,
              threadId: owner.threadId,
              prompt: "x",
              status: "running",
            },
          })
        ).id,
        status: "running",
        trigger: "routine",
        routineId: row.id,
      },
    });
    await expect(
      cancelUpcoming(deps(), { id: row.id, userId: owner.userId, botId: owner.botId }),
    ).rejects.toBeInstanceOf(TaskRunningError);
    await system.run.update({ where: { id: run.id }, data: { status: "completed" } });
    publishSpaceChange.mockClear();
    await cancelUpcoming(deps(), { id: row.id, userId: owner.userId, botId: owner.botId });
    expect(await taskRow("ev-up")).toBeNull();
    expect(publishSpaceChange).toHaveBeenCalledWith(owner.spaceId, "routines");
    await system.run.deleteMany({ where: { id: run.id } });
  });

  it("moves a task with its event, drops it when the event goes, and skips events with no task", async () => {
    const start = inMinutes(120);
    await setPrepTask(deps(), { ...base(), eventId: "ev-m", start, minutesBefore: 20 });
    await setPrepTask(deps(), { ...base(), eventId: "ev-g", start, minutesBefore: 20 });
    const moved = new Date(start.getTime() + 60 * MINUTE);
    await applyPrepUpkeep(deps(), base(), {
      moved: [
        { eventId: "ev-m", start: moved.toISOString() },
        { eventId: "ev-none", start: moved.toISOString() },
      ],
      gone: ["ev-g", "ev-none"],
    });
    const row = await taskRow("ev-m");
    expect(row!.nextRunAt!.getTime()).toBe(moved.getTime() - 20 * MINUTE);
    expect(row!.endsAt).toEqual(moved);
    expect(row!.prompt).toContain(moved.toISOString());
    expect(await taskRow("ev-g")).toBeNull();
    // A start that is now under a minute away removes the task.
    await applyPrepUpkeep(deps(), base(), {
      moved: [{ eventId: "ev-m", start: inMinutes(0.2).toISOString() }],
      gone: [],
    });
    expect(await taskRow("ev-m")).toBeNull();
  });

  it("leaves a failed preparation alone when its event moves", async () => {
    const start = inMinutes(120);
    await setPrepTask(deps(), { ...base(), eventId: "ev-failed", start, minutesBefore: 20 });
    const row = (await taskRow("ev-failed"))!;
    await system.routine.update({
      where: { id: row.id },
      data: { active: false, nextRunAt: null },
    });
    await applyPrepUpkeep(deps(), base(), {
      moved: [
        { eventId: "ev-failed", start: new Date(start.getTime() + 60 * MINUTE).toISOString() },
      ],
      gone: [],
    });
    expect(await taskRow("ev-failed")).toMatchObject({
      active: false,
      nextRunAt: null,
      endsAt: start,
    });
  });

  it("runs a task once, shows it leaving Coming up at the claim, and drops one woken after its event started", async () => {
    const runtime = (signals: string[]) =>
      createRunExecutor({
        prisma: system,
        jobs,
        events: {
          append: (input: Parameters<typeof appendEvent>[1]) => appendEvent(system, input),
          notify: async () => undefined,
          publishSpaceChange: async (_space: string, kind: string) => {
            signals.push(kind);
          },
        },
      } as unknown as Parameters<typeof createRunExecutor>[0]);
    await setPrepTask(deps(), {
      ...base(),
      eventId: "ev-run",
      start: inMinutes(60),
      minutesBefore: 15,
    });
    const due = (await taskRow("ev-run"))!;
    // Pull it forward so the wake is due now.
    const at = new Date(Date.now() - 1_000);
    await system.routine.update({ where: { id: due.id }, data: { nextRunAt: at } });
    const signals: string[] = [];
    await runtime(signals).wakeRoutine(due.id, at.toISOString());
    const run = await system.run.findFirstOrThrow({ where: { routineId: due.id } });
    expect(run.trigger).toBe("routine");
    expect(signals).toContain("routines");
    // The claim made it inactive; setting the event again revives the same row.
    expect(await taskRow("ev-run")).toMatchObject({ active: false, nextRunAt: null });
    await setPrepTask(deps(), {
      ...base(),
      eventId: "ev-run",
      start: inMinutes(90),
      minutesBefore: 15,
    });
    expect(await taskRow("ev-run")).toMatchObject({ id: due.id, active: true });
    await system.run.deleteMany({ where: { routineId: due.id } });

    // A wake that comes after the event started creates no run and removes the task.
    const late = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        name: "Prepare",
        prompt: "p",
        crons: ["@once"],
        active: true,
        nextRunAt: new Date(Date.now() - 20 * MINUTE),
        endsAt: new Date(Date.now() - 5 * MINUTE),
        taskKey: "prep:ev-late",
      },
    });
    const lateSignals: string[] = [];
    await runtime(lateSignals).wakeRoutine(late.id, late.nextRunAt!.toISOString());
    expect(await system.routine.findUnique({ where: { id: late.id } })).toBeNull();
    expect(await system.run.count({ where: { routineId: late.id } })).toBe(0);
    expect(lateSignals).toContain("routines");
  });

  it("removes tasks left inactive for a week", async () => {
    const old = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Prepare",
        prompt: "p",
        crons: ["@once"],
        active: false,
        taskKey: "prep:ev-stale",
      },
    });
    await system.$executeRaw`UPDATE "routines" SET "updatedAt" = now() - interval '8 days' WHERE id = ${old.id}`;
    await deleteStaleTasks(deps());
    expect(await taskRow("ev-stale")).toBeNull();
  });

  describe("the wake tool", () => {
    const call = (
      args: Record<string, unknown>,
      overrides: { calendarEvents?: Map<string, unknown>; thread?: object; kind?: string } = {},
    ) => {
      const ctx = {
        deps: deps(),
        run: { userId: owner.userId, spaceId: owner.spaceId },
        bot: { id: owner.botId, userId: owner.userId, kind: overrides.kind ?? CHIEF_KIND },
        thread: {
          id: owner.threadId,
          groupId: null,
          externalConversationId: null,
          ...overrides.thread,
        },
        state: { calendarEvents: overrides.calendarEvents ?? new Map() },
      };
      return wakeTools.wake!(
        ctx as never,
        { name: "wake", args, finish: (value: unknown) => value } as never,
      );
    };
    const event = (start: Date, allDay = false) => ({
      start: allDay ? start.toISOString().slice(0, 10) : start.toISOString(),
      end: start.toISOString(),
      allDay,
    });

    it("sets a preparation only for an event this run read, with the wake time from the provider", async () => {
      const start = inMinutes(90);
      const seen = new Map([["ev-w", event(start)]]);
      await expect(call({ action: "set", eventId: "ev-w" })).resolves.toEqual({
        error: expect.stringContaining("Read the event"),
      });
      await expect(
        call({ action: "set", eventId: "ev-w" }, { calendarEvents: seen }),
      ).resolves.toMatchObject({
        ok: true,
        eventId: "ev-w",
      });
      expect((await taskRow("ev-w"))!.nextRunAt!.getTime()).toBe(start.getTime() - 15 * MINUTE);
      await expect(call({ action: "list" })).resolves.toEqual({
        tasks: [expect.objectContaining({ eventId: "ev-w" })],
      });
      await expect(call({ action: "cancel", eventId: "ev-w" })).resolves.toEqual({
        ok: true,
        cancelled: true,
      });
    });

    it("refuses an all-day event, a bad id, another bot, and a group chat", async () => {
      const seen = new Map([["ev-day", event(inMinutes(90), true)]]);
      await expect(
        call({ action: "set", eventId: "ev-day" }, { calendarEvents: seen }),
      ).resolves.toEqual({
        error: expect.stringContaining("all-day"),
      });
      await expect(call({ action: "set", eventId: "has space" })).resolves.toEqual({
        error: expect.stringContaining("action"),
      });
      const readable = new Map([["ev-x", event(inMinutes(90))]]);
      await expect(
        call({ action: "set", eventId: "ev-x" }, { calendarEvents: readable, kind: "specialist" }),
      ).resolves.toEqual({ error: expect.stringContaining("own chat") });
      await expect(
        call(
          { action: "set", eventId: "ev-x" },
          { calendarEvents: readable, thread: { groupId: "g1" } },
        ),
      ).resolves.toEqual({ error: expect.stringContaining("own chat") });
      expect(await taskRow("ev-x")).toBeNull();
    });
  });
});
