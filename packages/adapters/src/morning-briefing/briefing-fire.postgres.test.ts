import { randomUUID } from "node:crypto";
import type { BackgroundJob, JobPublisher } from "@rakazo/adapter-kit";
import { TransientModelError } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEvent,
  asSystem,
  CHIEF_KIND,
  createDb,
  MORNING_BRIEFING,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prepKey } from "../meeting-prep/prep-source.js";
import { scrubRoutineRunNotes } from "../meeting-prep/routine-notes-scrub.js";
import { scheduleRoutineRetry } from "../runs/assembly/run-routines.js";
import { createRunExecutor } from "../runs/executor/executor.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  BRIEFING_FALLBACK_TEXT,
  BRIEFING_TOOL_SCOPE,
  checkBriefingScrub,
  endBriefingRun,
} from "./briefing-run.js";
import {
  briefingNote,
  briefingTaskText,
  MORNING_BRIEFING_PROMPT,
} from "./morning-briefing.prompt.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const connector = { connectorId: "composio", app: "outlook" };

/** A fixed-offset zone in which it is about noon now, so "later today" holds whenever this runs. */
function middayZone(now = new Date()): string {
  const offset = ((12 - now.getUTCHours() + 12 + 24) % 24) - 12;
  return offset === 0 ? "Etc/GMT" : offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

const facts = (title: string) => ({
  today: "2026-12-05",
  timeZone: "UTC",
  calendar: {
    status: "ok" as const,
    events: [
      { title, start: "2026-12-05T10:00", end: "2026-12-05T11:00", allDay: false, meeting: true },
    ],
  },
  mail: { status: "none" as const, unread: 0, messages: [], more: false },
});

describePostgres("the morning briefing at its time (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `briefing-${randomUUID()}@rakazo.test`;
  const queued: BackgroundJob[] = [];
  const notify = vi.fn(async () => undefined);
  const send = vi.fn(async () => undefined);
  let events: unknown[] = [];
  const jobs = {
    cancelIn: async () => undefined,
    enqueueIn: async (_tx: unknown, job: BackgroundJob) => {
      queued.push(job);
    },
    enqueue: async (job: BackgroundJob) => {
      queued.push(job);
    },
    cancel: async () => undefined,
    close: async () => undefined,
  } as unknown as JobPublisher;
  const calendarProvider = {
    supportsCalendar: () => true,
    calendar: async (_connection: unknown, operation: { action: string }) =>
      operation.action === "list_calendars"
        ? {
            status: "ok",
            data: {
              calendars: [
                {
                  source: "connected",
                  accountId: "account",
                  calendarId: "cal-a",
                  name: "Calendar",
                  accountName: "Work",
                  writable: true,
                  owned: true,
                  primary: true,
                },
              ],
            },
          }
        : { status: "ok", data: { truncated: false, events } },
  };
  const executorDeps = () =>
    ({
      prisma: system,
      jobs,
      connectors: { managed: () => ({ calendarProvider }) },
      events: {
        append: (input: Parameters<typeof appendEvent>[1]) => appendEvent(system, input),
        notify,
        publishChatAlert: async () => undefined,
        publishSpaceChange: async () => undefined,
      },
      notifications: { send },
    }) as unknown as ExecutorDeps;
  const executor = () =>
    createRunExecutor(executorDeps() as unknown as Parameters<typeof createRunExecutor>[0]);

  const meeting = (id: string, startsInMinutes: number) => ({
    id,
    title: `Meeting ${id}`,
    calendar: { source: "connected", accountId: "account", calendarId: "cal-a" },
    start: new Date(Date.now() + startsInMinutes * MINUTE).toISOString(),
    end: new Date(Date.now() + (startsInMinutes + 30) * MINUTE).toISOString(),
    allDay: false,
    response: "accepted",
    others: 1,
  });

  async function briefing(data: { nextRunAt?: Date; timezone?: string } = {}) {
    return system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Morning briefing",
        prompt: MORNING_BRIEFING_PROMPT,
        crons: ["0 8 * * *"],
        timezone: data.timezone ?? middayZone(),
        active: true,
        notify: true,
        inChat: false,
        builtin: MORNING_BRIEFING,
        nextRunAt: data.nextRunAt ?? new Date(Date.now() - 2 * MINUTE),
      },
    });
  }
  const wake = (routine: { id: string; nextRunAt: Date | null }) =>
    executor().wakeRoutine(routine.id, routine.nextRunAt!.toISOString());
  const watchCalendar = () =>
    system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Outlook monitor",
        prompt: "Watch.",
        crons: ["@once"],
        active: true,
        watch: {
          kind: "tool",
          tool: "list_calendar_events",
          args: { windowHours: 36, ...connector },
          everyMinutes: 5,
        },
      },
    });
  const prepRows = () =>
    system.routine.findMany({ where: { botId: owner.botId, taskKey: { not: null } } });

  async function failedRun(routineId: string, prompt: string) {
    const task = await system.task.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        prompt,
        status: "failed",
      },
    });
    const run = await system.run.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        threadId: owner.threadId,
        userId: owner.userId,
        taskId: task.id,
        status: "failed",
        trigger: "routine",
        routineId,
        specialistToolScope: [...BRIEFING_TOOL_SCOPE],
      },
    });
    return { task, run };
  }

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    owner = (await runAsSystem("briefing fire fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    ))!;
    await system.bot.update({ where: { id: owner.botId }, data: { kind: CHIEF_KIND } });
  });
  beforeEach(async () => {
    await system.routine.deleteMany({ where: { botId: owner.botId } });
    await system.connection.deleteMany({ where: { spaceId: owner.spaceId } });
    await system.connection.create({
      data: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        connectorId: connector.connectorId,
        provider: connector.app,
        displayName: "Work",
        providerRef: "ref",
        status: "connected",
      },
    });
    events = [];
    queued.length = 0;
    notify.mockClear();
    send.mockClear();
  });
  afterAll(async () => {
    if (owner) {
      await system.routine.deleteMany({ where: { botId: owner.botId } });
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: owner.spaceId } });
      await system.user.deleteMany({ where: { id: owner.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("starts one run limited to read tools, with the day's facts in its task, even on a silent day", async () => {
    const routine = await briefing();
    await wake(routine);
    await wake(routine);
    const runs = await system.run.findMany({
      where: { routineId: routine.id },
      include: { task: true },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.specialistToolScope).toEqual([...BRIEFING_TOOL_SCOPE]);
    expect(runs[0]?.task.prompt).toContain(MORNING_BRIEFING_PROMPT);
    expect(runs[0]?.task.prompt).toContain('"calendar":{"status":"none"');
    expect(queued.map((job) => job.name)).toContain("routine.prep-check");
  });

  it("drops an occurrence whose local day is over, and moves to the next", async () => {
    const dueAt = new Date(Date.now() - 3 * 24 * HOUR);
    const routine = await briefing({ nextRunAt: dueAt });
    await wake(routine);
    expect(await system.run.count({ where: { routineId: routine.id } })).toBe(0);
    const moved = await system.routine.findUniqueOrThrow({ where: { id: routine.id } });
    expect(moved.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("makes each of today's meetings one preparation under the owner's watch, and none twice", async () => {
    await watchCalendar();
    events = [meeting("ev-1", 30), meeting("ev-2", 90)];
    const routine = await briefing();
    await wake(routine);
    expect(await prepRows()).toHaveLength(2);
    const run = await system.run.findFirstOrThrow({
      where: { routineId: routine.id },
      include: { task: true },
    });
    expect(run.task.prompt).toContain('"prep":"scheduled"');
    await system.run.updateMany({
      where: { routineId: routine.id },
      data: { status: "completed" },
    });
    const next = await system.routine.update({
      where: { id: routine.id },
      data: { nextRunAt: new Date(Date.now() - MINUTE) },
    });
    await wake(next);
    expect(await prepRows()).toHaveLength(2);
  });

  it("makes no preparation without the owner's watch, and keeps a meeting at the next midnight", async () => {
    events = [meeting("ev-1", 30)];
    const routine = await briefing();
    await wake(routine);
    expect(await prepRows()).toHaveLength(0);
    const run = await system.run.findFirstOrThrow({
      where: { routineId: routine.id },
      include: { task: true },
    });
    expect(run.task.prompt).toContain('"prep":"off"');

    await watchCalendar();
    const source = { ...connector, calendarId: "cal-a", eventId: "tomorrow" };
    const startsAt = new Date(Date.now() + 14 * HOUR);
    await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Prepare",
        prompt: "Prepare.",
        crons: ["@once"],
        active: true,
        nextRunAt: new Date(startsAt.getTime() - 15 * MINUTE),
        endsAt: startsAt,
        taskKey: prepKey(source, source.eventId),
        watchState: { prep: source },
      },
    });
    await system.run.updateMany({
      where: { routineId: routine.id },
      data: { status: "completed" },
    });
    const next = await system.routine.update({
      where: { id: routine.id },
      data: { nextRunAt: new Date(Date.now() - MINUTE) },
    });
    await wake(next);
    expect((await prepRows()).map((row) => row.endsAt?.getTime())).toContain(startsAt.getTime());
  });

  it("scrubs the note when the run ends, and posts one line only to the owner when it ended with nothing", async () => {
    const routine = await briefing();
    await system.routine.update({ where: { id: routine.id }, data: { lastRunAt: new Date() } });
    const prompt =
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts("Secret meeting")));
    const { task, run } = await failedRun(routine.id, prompt);
    await system.run.update({ where: { id: run.id }, data: { status: "completed" } });
    await endBriefingRun(executorDeps(), { ...run, taskId: task.id });
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "Secret meeting",
    );
    expect(queued.map((job) => job.name)).toContain("routine.prep-check");

    await checkBriefingScrub(executorDeps(), routine.id);
    await checkBriefingScrub(executorDeps(), routine.id);
    const lines = await system.message.findMany({
      where: {
        threadId: owner.threadId,
        clientNonce: { startsWith: `briefing-fallback:${routine.id}` },
      },
    });
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0]?.blocks)).toContain(BRIEFING_FALLBACK_TEXT);
    expect(JSON.stringify(lines[0]?.blocks)).not.toContain("Secret meeting");
    for (const [, target] of send.mock.calls as unknown as Array<[unknown, { userId: string }]>)
      expect(target.userId).toBe(owner.userId);
  });

  it("scrubs the note of a run whose routine was deleted while it waited", async () => {
    const routine = await briefing();
    const prompt =
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts("Secret meeting")));
    const { task, run } = await failedRun(routine.id, prompt);
    await endBriefingRun(executorDeps(), { ...run, routineId: null, taskId: task.id });
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "Secret meeting",
    );
  });

  it("scrubs the notes of a routine's runs before the routine is deleted", async () => {
    const routine = await briefing();
    const prompt =
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts("Secret meeting")));
    const { task } = await failedRun(routine.id, prompt);
    await scrubRoutineRunNotes(system, routine.id);
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "Secret meeting",
    );
  });

  it("posts nothing for a briefing that was delivered, stopped, or failed", async () => {
    for (const [status, delivered] of [
      ["completed", true],
      ["cancelled", false],
      ["failed", false],
    ] as const) {
      const routine = await briefing();
      await system.routine.update({ where: { id: routine.id }, data: { lastRunAt: new Date() } });
      const { run } = await failedRun(routine.id, MORNING_BRIEFING_PROMPT);
      await system.run.update({ where: { id: run.id }, data: { status } });
      if (delivered)
        await system.message.create({
          data: {
            seq:
              ((
                await system.message.aggregate({
                  where: { threadId: owner.threadId },
                  _max: { seq: true },
                })
              )._max.seq ?? 0) + 1000,
            threadId: owner.threadId,
            botId: owner.botId,
            role: "bot",
            runId: run.id,
            blocks: [{ kind: "text", text: "Good morning" }],
          },
        });
      await checkBriefingScrub(executorDeps(), routine.id);
      expect(
        await system.message.count({
          where: {
            threadId: owner.threadId,
            clientNonce: { startsWith: `briefing-fallback:${routine.id}` },
          },
        }),
      ).toBe(0);
      await system.routine.delete({ where: { id: routine.id } });
    }
  });

  it("retries a briefing after read-only tool calls with its scope and a fresh note, and an ordinary routine not", async () => {
    const routine = await briefing({ nextRunAt: new Date(Date.now() + 20 * HOUR) });
    const { run } = await failedRun(
      routine.id,
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts("Old event"))),
    );
    await appendEvent(system, {
      spaceId: owner.spaceId,
      threadId: owner.threadId,
      botId: owner.botId,
      runId: run.id,
      type: "agent.tool.called",
      payload: { name: "recall_memory" },
    });
    const error = new TransientModelError("busy");
    await expect(scheduleRoutineRetry(executorDeps(), run, error)).resolves.toBe(true);

    events = [meeting("fresh", 60)];
    await executor().retryRoutineRun(run.id);
    const retry = await system.run.findFirstOrThrow({
      where: { retryOfRunId: run.id },
      include: { task: true },
    });
    expect(retry.specialistToolScope).toEqual([...BRIEFING_TOOL_SCOPE]);
    expect(retry.task.prompt).toContain("Meeting fresh");
    expect(retry.task.prompt).not.toContain("Old event");
    expect(retry.task.prompt.split("This is the owner's morning briefing.")).toHaveLength(2);

    const ordinary = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Report",
        prompt: "Report.",
        crons: ["0 9 * * *"],
        active: true,
        nextRunAt: new Date(Date.now() + 20 * HOUR),
      },
    });
    const other = await failedRun(ordinary.id, "Report.");
    await appendEvent(system, {
      spaceId: owner.spaceId,
      threadId: owner.threadId,
      botId: owner.botId,
      runId: other.run.id,
      type: "agent.tool.called",
      payload: { name: "recall_memory" },
    });
    await expect(scheduleRoutineRetry(executorDeps(), other.run, error)).resolves.toBe(false);
  });

  it("does not retry a briefing that already recorded mail tasks, which a retry would list twice", async () => {
    const routine = await briefing({ nextRunAt: new Date(Date.now() + 20 * HOUR) });
    const { run } = await failedRun(
      routine.id,
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts("Event"))),
    );
    await appendEvent(system, {
      spaceId: owner.spaceId,
      threadId: owner.threadId,
      botId: owner.botId,
      runId: run.id,
      type: "agent.tool.called",
      payload: { name: "record_mail_tasks" },
    });
    await expect(
      scheduleRoutineRetry(executorDeps(), run, new TransientModelError("busy")),
    ).resolves.toBe(false);
    await system.routine.delete({ where: { id: routine.id } });
  });
});
