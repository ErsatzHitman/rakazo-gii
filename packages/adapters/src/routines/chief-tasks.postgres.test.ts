import { randomUUID } from "node:crypto";
import type { BackgroundJob, JobPublisher } from "@rakazo/adapter-kit";
import { routineJobKey } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEvent,
  asSystem,
  CHIEF_KIND,
  createDb,
  createSpecialistProfile,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrepEvent } from "../meeting-prep/prep-eligibility.js";
import { reconcilePrepTasks } from "../meeting-prep/prep-reconcile.js";
import type { PrepCalendar } from "../meeting-prep/prep-source.js";
import { prepKey } from "../meeting-prep/prep-source.js";
import { deleteAppPreparations } from "../meeting-prep/prep-switch-off.js";
import { createRunExecutor } from "../runs/executor/executor.js";
import { wakeTools } from "../runs/tools/run-tools-wake.js";
import { listSchedulesFromTool } from "../tools/schedule-tools.js";
import {
  cancelUpcoming,
  deletePrepRow,
  deleteStaleTasks,
  listPrepTasks,
  listUpcoming,
  MAX_OPEN_TASKS,
  rearmPrepRow,
  TaskNotFoundError,
  TaskRunningError,
} from "./chief-tasks.js";
import { deleteSpentRoutine } from "./routine-end.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;
const cal: PrepCalendar = { connectorId: "composio", app: "outlook", calendarId: "cal-a" };
const other: PrepCalendar = { ...cal, calendarId: "cal-b" };

describePostgres("the Chief's own task list (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string; threadId: string };
  let member: { userId: string };
  let watchId: string;
  const addresses = [`tasks-${randomUUID()}@rakazo.test`, `tasks-${randomUUID()}@rakazo.test`];
  const queued: BackgroundJob[] = [];
  const cancelled: string[] = [];
  let failEnqueue = false;
  const publishSpaceChange = vi.fn(async () => undefined);
  const jobs = {
    enqueueIn: async (_tx: unknown, job: BackgroundJob) => {
      if (failEnqueue) throw new Error("queue down");
      queued.push(job);
    },
    cancelIn: async (_tx: unknown, key: string) => {
      cancelled.push(key);
    },
    enqueue: async (job: BackgroundJob) => {
      queued.push(job);
    },
    cancel: async () => undefined,
    close: async () => undefined,
  } as unknown as JobPublisher;
  const deps = () => ({ prisma: system, jobs, events: { publishSpaceChange } });
  const who = (userId = owner.userId) => ({
    watchId,
    spaceId: owner.spaceId,
    botId: owner.botId,
    userId,
    threadId: owner.threadId,
    timeZone: "UTC",
  });
  const mine = () => ({ spaceId: owner.spaceId, userId: owner.userId, botId: owner.botId });
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
  const until = () => inMinutes(36 * 60);
  const meeting = (id: string, minutes: number, extra: Partial<PrepEvent> = {}): PrepEvent => ({
    id,
    start: inMinutes(minutes).toISOString(),
    end: inMinutes(minutes + 30).toISOString(),
    allDay: false,
    response: "accepted",
    others: 1,
    ...extra,
  });
  const reconcile = (
    events: PrepEvent[],
    calendar: PrepCalendar = cal,
    userId = owner.userId,
    span = until(),
  ) => reconcilePrepTasks(deps(), who(userId), { calendars: [{ calendar, events }], until: span });
  const rowFor = (eventId: string, calendar: PrepCalendar = cal, userId = owner.userId) =>
    system.routine.findFirst({
      where: { userId, botId: owner.botId, taskKey: prepKey(calendar, eventId) },
    });

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provision = (address: string) =>
      runAsSystem("chief tasks fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "email", address }),
      );
    owner = (await provision(addresses[0]!))!;
    member = (await provision(addresses[1]!))!;
    await system.bot.update({ where: { id: owner.botId }, data: { kind: CHIEF_KIND } });
  });
  beforeEach(async () => {
    await system.routine.deleteMany({ where: { botId: owner.botId } });
    await system.specialistProfile.deleteMany({ where: { spaceId: owner.spaceId } });
    watchId = (
      await system.routine.create({
        data: {
          spaceId: owner.spaceId,
          botId: owner.botId,
          userId: owner.userId,
          name: "Outlook monitor",
          prompt: "Watch the calendar.",
          crons: ["@once"],
          active: true,
          watch: { kind: "tool", tool: "list_calendar_events", everyMinutes: 5 },
        },
      })
    ).id;
    queued.length = 0;
    cancelled.length = 0;
    publishSpaceChange.mockClear();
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

  it("makes one preparation per meeting with other people, 15 minutes ahead, and repeating changes nothing", async () => {
    const longId = `${"a:b/c".repeat(60)}`;
    const events = [
      meeting("ev-1", 120),
      meeting(longId, 240),
      meeting("solo", 130, { others: 0 }),
      meeting("declined", 140, { response: "declined" }),
      meeting("all-day", 150, { allDay: true }),
    ];
    await expect(reconcile(events)).resolves.toBe(2);
    const rows = await system.routine.findMany({
      where: { botId: owner.botId, taskKey: { not: null } },
    });
    expect(rows).toHaveLength(2);
    const first = (await rowFor("ev-1"))!;
    expect(first).toMatchObject({
      crons: ["@once"],
      active: true,
      inChat: false,
      endsAt: new Date(events[0]!.start),
      watchState: { prep: { ...cal, eventId: "ev-1" } },
    });
    expect(first.nextRunAt!.getTime()).toBe(Date.parse(events[0]!.start) - 15 * MINUTE);
    expect(await rowFor(longId)).not.toBeNull();
    // Nothing a person or the model reads on the routine names the event.
    for (const row of rows) {
      expect(`${row.name}\n${row.prompt}`).not.toContain("ev-1");
      expect(`${row.name}\n${row.prompt}`).not.toContain("a:b/c");
    }
    expect(queued.filter((job) => job.name === "routine.wakeup")).toHaveLength(2);
    expect(publishSpaceChange).toHaveBeenCalledWith(owner.spaceId, "routines");
    expect(publishSpaceChange).toHaveBeenCalledWith(owner.spaceId, "specialists");
    // The owner's routine list and the Chief's schedule tools never show it.
    await expect(
      listSchedulesFromTool(deps(), { spaceId: owner.spaceId, botId: owner.botId }),
    ).resolves.toMatchObject({ routines: [{ routineId: watchId }] });
    await expect(listUpcoming(deps(), mine())).resolves.toHaveLength(2);

    queued.length = 0;
    publishSpaceChange.mockClear();
    await expect(reconcile(events)).resolves.toBe(0);
    expect(queued).toEqual([]);
    expect(publishSpaceChange).not.toHaveBeenCalled();
  });

  it("reuses the owner's meeting profile across name collisions and respects retirement", async () => {
    await createSpecialistProfile(system, owner, {
      name: "Meeting Specialist",
      description: "Custom meetings",
      instructions: "Prepare slides.",
    });
    await reconcile([meeting("one", 120), meeting("two", 150)]);
    const id = (await rowFor("one"))!.specialistProfileId!;
    expect((await rowFor("two"))!.specialistProfileId).toBe(id);
    const profile = await system.specialistProfile.findUniqueOrThrow({ where: { id } });
    expect(profile).toMatchObject({ name: "Meeting Specialist 2", userId: owner.userId });
    await system.specialistProfile.update({
      where: { id },
      data: { name: "Archived", retiredAt: new Date() },
    });
    await reconcile([meeting("three", 180)]);
    expect((await rowFor("three"))!.specialistProfileId).toBe(id);
    expect(
      await system.specialistProfile.count({ where: { spaceId: owner.spaceId, retiredAt: null } }),
    ).toBe(1);
  });

  it("moves a preparation with its meeting and removes it when the meeting is cancelled or no longer one", async () => {
    await reconcile([meeting("moves", 120), meeting("goes", 150), meeting("solo-later", 180)]);
    publishSpaceChange.mockClear();
    const moved = meeting("moves", 200);
    await reconcile([moved, meeting("solo-later", 180, { others: 0 })]);
    const row = (await rowFor("moves"))!;
    expect(row.endsAt).toEqual(new Date(moved.start));
    expect(row.nextRunAt!.getTime()).toBe(Date.parse(moved.start) - 15 * MINUTE);
    expect(await rowFor("goes")).toBeNull();
    expect(await rowFor("solo-later")).toBeNull();
    expect(cancelled).toHaveLength(2);
    expect(publishSpaceChange).toHaveBeenCalledTimes(1);
  });

  it("touches only the calendars it read, and leaves meetings past the span and past starts alone", async () => {
    const onA = meeting("on-a", 120);
    const onB = meeting("on-b", 120);
    await reconcile([onA], cal);
    await reconcile([onB], other);
    await reconcile([meeting("far", 40 * 60)], cal, owner.userId, inMinutes(48 * 60));
    // The same id on another calendar is another meeting's row, so it is made too.
    await reconcile([onA, onB], other);
    expect(await rowFor("on-a", other)).not.toBeNull();
    await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Prepare",
        prompt: "p",
        crons: ["@once"],
        active: true,
        nextRunAt: inMinutes(-30),
        endsAt: inMinutes(-5),
        taskKey: prepKey(cal, "past"),
      },
    });
    // Reading calendar A empty removes A's upcoming rows only.
    await reconcile([], cal);
    expect(await rowFor("on-a", cal)).toBeNull();
    expect(await rowFor("on-b", other)).not.toBeNull();
    expect(await rowFor("on-a", other)).not.toBeNull();
    expect(await rowFor("far", cal)).not.toBeNull();
    expect(await rowFor("past", cal)).not.toBeNull();
  });

  it("makes no preparation once the watch that read the meeting is paused or deleted", async () => {
    await system.routine.update({ where: { id: watchId }, data: { active: false } });
    await expect(reconcile([meeting("paused", 120)])).resolves.toBe(0);
    await system.routine.delete({ where: { id: watchId } });
    await expect(reconcile([meeting("deleted", 120)])).resolves.toBe(0);
    expect(await rowFor("paused")).toBeNull();
    expect(await rowFor("deleted")).toBeNull();
    expect(queued).toEqual([]);
  });

  it("gives each member their own preparation for the same meeting", async () => {
    await reconcile([meeting("shared", 120)]);
    await reconcilePrepTasks(deps(), who(member.userId), {
      calendars: [{ calendar: cal, events: [meeting("shared", 120)] }],
      until: until(),
    });
    expect(await system.routine.count({ where: { taskKey: prepKey(cal, "shared") } })).toBe(2);
  });

  it("does not make a skipped or spent preparation again, and a second skip is not an error", async () => {
    const events = [meeting("skipped", 120), meeting("spent", 150)];
    await reconcile(events);
    const skipped = (await rowFor("skipped"))!;
    publishSpaceChange.mockClear();
    await cancelUpcoming(deps(), { id: skipped.id, userId: owner.userId, botId: owner.botId });
    expect(publishSpaceChange).toHaveBeenCalledWith(owner.spaceId, "routines");
    expect(cancelled).toContain(routineJobKey(skipped.id));
    await cancelUpcoming(deps(), { id: skipped.id, userId: owner.userId, botId: owner.botId });
    // A claim leaves the spent row inactive, and finishing the run keeps it.
    const spent = (await rowFor("spent"))!;
    await system.routine.update({
      where: { id: spent.id },
      data: { active: false, nextRunAt: null, lastRunAt: new Date() },
    });
    await deleteSpentRoutine(
      { prisma: system, events: { notify: async () => undefined, publishSpaceChange } },
      {
        spaceId: owner.spaceId,
        routineId: spent.id,
        userId: owner.userId,
      },
    );
    await reconcile(events);
    expect(await rowFor("skipped")).toMatchObject({ id: skipped.id, active: false });
    expect(await rowFor("spent")).toMatchObject({ id: spent.id, active: false });
    expect(
      await system.routine.count({ where: { botId: owner.botId, taskKey: { not: null } } }),
    ).toBe(2);
    await expect(listUpcoming(deps(), mine())).resolves.toEqual([]);
  });

  it("arms a spent preparation again when its meeting moves later, and leaves a skipped one skipped", async () => {
    await reconcile([meeting("fired", 120), meeting("skipped", 150)]);
    const fired = (await rowFor("fired"))!;
    const skipped = (await rowFor("skipped"))!;
    await system.routine.update({
      where: { id: fired.id },
      data: { active: false, nextRunAt: null, lastRunAt: new Date() },
    });
    await cancelUpcoming(deps(), { id: skipped.id, userId: owner.userId, botId: owner.botId });
    queued.length = 0;
    const moved = meeting("fired", 300);
    await reconcile([moved, meeting("skipped", 330)]);
    const rearmed = await rowFor("fired");
    expect(rearmed).toMatchObject({ id: fired.id, active: true, lastRunAt: null });
    expect(rearmed?.endsAt).toEqual(new Date(moved.start));
    expect(rearmed?.nextRunAt?.getTime()).toBe(Date.parse(moved.start) - 15 * MINUTE);
    expect(queued).toHaveLength(1);
    expect(await rowFor("skipped")).toMatchObject({ active: false, nextRunAt: null });
  });

  it("keeps a spent preparation spent when its meeting only slips near the slot it was briefed for", async () => {
    await reconcile([meeting("slip", 120)]);
    const fired = (await rowFor("slip"))!;
    await system.routine.update({
      where: { id: fired.id },
      data: { active: false, nextRunAt: null, lastRunAt: new Date() },
    });
    queued.length = 0;
    const slipped = meeting("slip", 130);
    await expect(reconcile([slipped])).resolves.toBe(0);
    expect(await rowFor("slip")).toMatchObject({ active: false, nextRunAt: null });
    expect((await rowFor("slip"))?.endsAt).toEqual(new Date(slipped.start));
    expect(queued).toEqual([]);
  });

  it("writes nothing when a claim landed after the row was read, so a spent row is never armed again", async () => {
    await reconcile([meeting("raced", 120)]);
    const read = (await rowFor("raced"))!;
    const stale = { ...read, taskKey: read.taskKey! };
    await system.routine.update({
      where: { id: read.id },
      data: { active: false, nextRunAt: null, lastRunAt: new Date() },
    });
    queued.length = 0;
    cancelled.length = 0;
    await expect(rearmPrepRow(deps(), stale, inMinutes(300), "UTC", new Date())).resolves.toBe(
      false,
    );
    await expect(deletePrepRow(deps(), stale)).resolves.toBe(false);
    expect(await rowFor("raced")).toMatchObject({ active: false, nextRunAt: null });
    expect(queued).toEqual([]);
    expect(cancelled).toEqual([]);
  });

  it("leaves no preparation behind when its wake-up job cannot be written", async () => {
    failEnqueue = true;
    await expect(reconcile([meeting("lost", 60)])).rejects.toThrow("queue down");
    failEnqueue = false;
    expect(await rowFor("lost")).toBeNull();
  });

  it("wakes soon for a meeting already inside its lead", async () => {
    await reconcile([meeting("soon", 10)]);
    const row = (await rowFor("soon"))!;
    expect(row.nextRunAt!.getTime() - Date.now()).toBeLessThan(10_000);
    expect(row.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("stops at the open limit without failing, makes the soonest first, and still moves what exists", async () => {
    for (let index = 0; index < MAX_OPEN_TASKS - 1; index += 1)
      await system.routine.create({
        data: {
          spaceId: owner.spaceId,
          botId: owner.botId,
          userId: owner.userId,
          name: "Prepare",
          prompt: "p",
          crons: ["@once"],
          active: true,
          nextRunAt: inMinutes(600 + index),
          endsAt: inMinutes(615 + index),
          taskKey: `prep:fill-${index}`,
        },
      });
    await expect(reconcile([meeting("late", 300), meeting("early", 90)])).resolves.toBe(1);
    expect(await rowFor("early")).not.toBeNull();
    expect(await rowFor("late")).toBeNull();
    await expect(reconcile([meeting("early", 100), meeting("late", 300)])).resolves.toBe(1);
    expect((await rowFor("early"))!.endsAt!.getTime()).toBeGreaterThan(Date.now() + 95 * MINUTE);
  });

  it("answers Coming up for the owner only, and never while the preparation is running", async () => {
    await reconcile([meeting("ev-up", 60)]);
    const row = (await rowFor("ev-up"))!;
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
    await system.run.deleteMany({ where: { id: run.id } });
  });

  it("removes only the preparations of the app switched off, and leaves a source it cannot read", async () => {
    await reconcile([meeting("outlook-1", 120)], cal);
    await reconcile([meeting("google-1", 120)], { ...cal, app: "googlecalendar" });
    const broken = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Prepare",
        prompt: "p",
        crons: ["@once"],
        active: true,
        nextRunAt: inMinutes(60),
        endsAt: inMinutes(75),
        taskKey: "prep:broken",
        watchState: { prep: "nope" },
      },
    });
    const removed = await system.$transaction((tx) =>
      deleteAppPreparations(tx, {
        userId: owner.userId,
        botId: owner.botId,
        connectorId: "composio",
        app: "Outlook",
      }),
    );
    expect(removed).toHaveLength(1);
    expect(await rowFor("outlook-1", cal)).toBeNull();
    expect(await rowFor("google-1", { ...cal, app: "googlecalendar" })).not.toBeNull();
    expect(await system.routine.findUnique({ where: { id: broken.id } })).not.toBeNull();
  });

  it("drops a preparation woken after its meeting started, without a run", async () => {
    const signals: string[] = [];
    const executor = createRunExecutor({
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
        taskKey: prepKey(cal, "ev-late"),
      },
    });
    await executor.wakeRoutine(late.id, late.nextRunAt!.toISOString());
    expect(await system.routine.findUnique({ where: { id: late.id } })).toBeNull();
    expect(await system.run.count({ where: { routineId: late.id } })).toBe(0);
    expect(signals).toContain("routines");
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
        taskKey: prepKey(cal, "ev-stale"),
      },
    });
    await system.$executeRaw`UPDATE "routines" SET "updatedAt" = now() - interval '8 days' WHERE id = ${old.id}`;
    await deleteStaleTasks(deps());
    expect(await rowFor("ev-stale")).toBeNull();
  });

  describe("the wake tool", () => {
    const call = (
      args: Record<string, unknown>,
      overrides: { thread?: object; kind?: string } = {},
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
      };
      return wakeTools.wake!(
        ctx as never,
        { name: "wake", args, finish: (value: unknown) => value } as never,
      );
    };

    it("lists the preparations made for the Chief and skips one by its event id on any calendar", async () => {
      await reconcile([meeting("ev-w", 90)], cal);
      await expect(call({ action: "list" })).resolves.toEqual({
        tasks: [expect.objectContaining({ eventId: "ev-w" })],
      });
      await expect(listPrepTasks(deps(), mine())).resolves.toHaveLength(1);
      await expect(call({ action: "cancel", eventId: "ev-w" })).resolves.toEqual({
        ok: true,
        cancelled: true,
      });
      expect(await rowFor("ev-w")).toMatchObject({ active: false });
      await expect(call({ action: "cancel", eventId: "ev-w" })).resolves.toEqual({
        ok: true,
        cancelled: false,
      });
      await expect(call({ action: "set", eventId: "ev-w" })).resolves.toEqual({
        error: expect.stringContaining("action"),
      });
    });

    it("answers only the Chief in its own chat", async () => {
      await expect(call({ action: "list" }, { kind: "specialist" })).resolves.toEqual({
        error: expect.stringContaining("own chat"),
      });
      await expect(call({ action: "list" }, { thread: { groupId: "g1" } })).resolves.toEqual({
        error: expect.stringContaining("own chat"),
      });
    });
  });
});
