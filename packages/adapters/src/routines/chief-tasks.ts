import type { JobPublisher } from "@rakazo/adapter-kit";
import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import { ACTIVE_RUN_STATUSES, ClientError, ONCE_ROUTINE_CRON } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { advisoryLock } from "../locks/advisory-lock.js";
import { prepPrompt } from "./chief-tasks.prompt.js";

/** What the Chief's own scheduled work needs: rows, their wake-up jobs, and the list signal. */
export type TaskDeps = {
  prisma: PrismaClient;
  jobs: JobPublisher;
  events: Pick<ThreadEvents, "publishSpaceChange">;
};

export const MAX_OPEN_TASKS = 50;
const TASK_HORIZON_MS = 31 * 86_400_000;
const MIN_LEAD_MS = 60_000;
const SOONEST_WAKE_MS = 5_000;
const PREP_PREFIX = "prep:";

/** Both calendar providers' event id alphabets; no spaces. */
export const EVENT_ID_PATTERN = /^[A-Za-z0-9_=@.-]{1,200}$/;

/** What is known of an event the run read; the wake time comes from here, never from the model. */
export type ReadCalendarEvent = { start: string; end: string; allDay: boolean };

export const prepKey = (eventId: string) => `${PREP_PREFIX}${eventId}`;

export class TaskNotFoundError extends ClientError {
  constructor() {
    super("NOT_FOUND", "That task is no longer scheduled.");
  }
}

export class TaskRunningError extends ClientError {
  constructor() {
    super("CONFLICT", "That task is already running.");
  }
}

/** "Prepare for the Thu 10:00 AM meeting", the only words a person sees for a prepared wake-up. */
function prepName(start: Date, timeZone: string): string {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(start);
  return `Prepare for the ${when} meeting`;
}

function prepContent(start: Date, eventId: string, timeZone: string) {
  const local = new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "full",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(start);
  return {
    name: prepName(start, timeZone),
    prompt: prepPrompt({ eventId, start: start.toISOString(), local: `${local}, ${timeZone}` }),
  };
}

/** Signals that Coming up changed, so an open list re-reads. */
export const publishUpcoming = (deps: Pick<TaskDeps, "events">, spaceId: string) =>
  bestEffort("publish upcoming change", deps.events.publishSpaceChange?.(spaceId, "routines"));

/** The wake time: the lead before the start, but never sooner than a moment from now. */
const wakeTime = (start: Date, minutesBefore: number, now: Date) =>
  new Date(Math.max(start.getTime() - minutesBefore * 60_000, now.getTime() + SOONEST_WAKE_MS));

/**
 * Sets, or moves, the one preparation for a calendar event. It runs once, with a fixed
 * instruction, at its wake time. The row and its wake-up job commit together.
 */
export async function setPrepTask(
  deps: TaskDeps,
  input: {
    spaceId: string;
    botId: string;
    userId: string;
    threadId: string;
    eventId: string;
    start: Date;
    minutesBefore: number;
    timeZone: string;
  },
  now = new Date(),
): Promise<{ eventId: string; runAt: string; name: string } | { error: string }> {
  const untilStart = input.start.getTime() - now.getTime();
  if (untilStart < MIN_LEAD_MS)
    return { error: "That event starts in under a minute or has started." };
  if (untilStart > TASK_HORIZON_MS) return { error: "That event is more than 31 days away." };
  const runAt = wakeTime(input.start, input.minutesBefore, now);
  const taskKey = prepKey(input.eventId);
  const { name, prompt } = prepContent(input.start, input.eventId, input.timeZone);
  const outcome = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "wake_task", `${input.userId}:${input.botId}:${taskKey}`);
    const existing = await tx.routine.findFirst({
      where: { userId: input.userId, botId: input.botId, taskKey },
      select: { id: true },
    });
    if (
      !existing &&
      (await tx.routine.count({
        where: { userId: input.userId, botId: input.botId, taskKey: { not: null }, active: true },
      })) >= MAX_OPEN_TASKS
    )
      return "full" as const;
    const data = {
      name,
      prompt,
      crons: [ONCE_ROUTINE_CRON],
      timezone: input.timeZone,
      threadId: input.threadId,
      active: true,
      notify: true,
      inChat: false,
      nextRunAt: runAt,
      endsAt: input.start,
      accountFailures: 0,
      failurePausedAt: null,
    };
    const row = existing
      ? await tx.routine.update({ where: { id: existing.id }, data })
      : await tx.routine.create({
          data: {
            ...data,
            spaceId: input.spaceId,
            botId: input.botId,
            userId: input.userId,
            taskKey,
          },
        });
    await deps.jobs.enqueueIn(tx, routineWakeupJob(row.id, runAt));
    return "set" as const;
  });
  if (outcome === "full")
    return { error: `You already have ${MAX_OPEN_TASKS} tasks scheduled. Cancel one first.` };
  await publishUpcoming(deps, input.spaceId);
  return { eventId: input.eventId, runAt: runAt.toISOString(), name };
}

/**
 * Removes one task and its wake-up job in one transaction, unless a run of it is active.
 * Returns whether a row was removed.
 */
export async function cancelTask(
  deps: Pick<TaskDeps, "prisma" | "jobs">,
  where: { id?: string; userId: string; botId: string; taskKey?: string },
): Promise<{ removed: boolean; running: boolean; spaceId?: string }> {
  return deps.prisma.$transaction(async (tx) => {
    const row = await tx.routine.findFirst({
      where: { ...where, taskKey: where.taskKey ?? { not: null } },
      select: { id: true, spaceId: true },
    });
    if (!row) return { removed: false, running: false };
    const deleted = await tx.routine.deleteMany({
      where: { id: row.id, runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } } },
    });
    if (!deleted.count) return { removed: false, running: true };
    await deps.jobs.cancelIn(tx, routineJobKey(row.id));
    return { removed: true, running: false, spaceId: row.spaceId };
  });
}

/** Cancels the preparation for an event. An event with none is not an error. */
export async function cancelPrepTask(
  deps: TaskDeps,
  input: { userId: string; botId: string; eventId: string },
): Promise<{ cancelled: boolean }> {
  const result = await cancelTask(deps, {
    userId: input.userId,
    botId: input.botId,
    taskKey: prepKey(input.eventId),
  });
  if (result.spaceId) await publishUpcoming(deps, result.spaceId);
  return { cancelled: result.removed };
}

/** Cancels a task the viewer sees under Coming up. */
export async function cancelUpcoming(
  deps: TaskDeps,
  input: { id: string; userId: string; botId: string },
): Promise<void> {
  const result = await cancelTask(deps, input);
  if (result.running) throw new TaskRunningError();
  if (!result.removed) throw new TaskNotFoundError();
  if (result.spaceId) await publishUpcoming(deps, result.spaceId);
}

export async function listPrepTasks(
  deps: Pick<TaskDeps, "prisma">,
  input: { userId: string; botId: string },
) {
  const rows = await deps.prisma.routine.findMany({
    where: {
      ...input,
      taskKey: { startsWith: PREP_PREFIX },
      active: true,
      nextRunAt: { not: null },
    },
    orderBy: { nextRunAt: "asc" },
    take: MAX_OPEN_TASKS,
    select: { taskKey: true, nextRunAt: true, name: true },
  });
  return rows.map((row) => ({
    eventId: row.taskKey?.slice(PREP_PREFIX.length) ?? "",
    runAt: row.nextRunAt?.toISOString() ?? "",
    name: row.name,
  }));
}

/** The owner's open tasks, soonest first, as Coming up shows them. */
export async function listUpcoming(
  deps: Pick<TaskDeps, "prisma">,
  input: { spaceId: string; userId: string; botId: string },
) {
  const rows = await deps.prisma.routine.findMany({
    where: { ...input, taskKey: { not: null }, active: true, nextRunAt: { not: null } },
    orderBy: { nextRunAt: "asc" },
    take: MAX_OPEN_TASKS,
    select: { id: true, name: true, nextRunAt: true },
  });
  return rows.flatMap((row) =>
    row.nextRunAt ? [{ id: row.id, name: row.name, runAt: row.nextRunAt.toISOString() }] : [],
  );
}

/** What a calendar check saw happen to events the Chief may be preparing for. */
export type PrepUpkeep = { moved: Array<{ eventId: string; start: string }>; gone: string[] };

/**
 * Keeps the preparations in step with the calendar, with no model: a moved event shifts its
 * task by the same lead, a cancelled one removes it. Repeating the same upkeep changes nothing.
 */
export async function applyPrepUpkeep(
  deps: TaskDeps,
  routine: { spaceId: string; botId: string; userId: string },
  upkeep: PrepUpkeep,
  now = new Date(),
): Promise<void> {
  const ids = [...upkeep.gone, ...upkeep.moved.map((event) => event.eventId)];
  if (!ids.length) return;
  const rows = await deps.prisma.routine.findMany({
    where: {
      userId: routine.userId,
      botId: routine.botId,
      taskKey: { in: ids.map(prepKey) },
    },
    select: { id: true, taskKey: true, endsAt: true, nextRunAt: true, timezone: true },
  });
  const byKey = new Map(rows.map((row) => [row.taskKey, row]));
  let changed = false;
  for (const eventId of upkeep.gone) {
    if (!byKey.has(prepKey(eventId))) continue;
    changed = (await cancelPrepTask(deps, { ...routine, eventId })).cancelled || changed;
  }
  for (const { eventId, start } of upkeep.moved) {
    const row = byKey.get(prepKey(eventId));
    const newStart = new Date(start);
    // A row without a wake time is a failed preparation, not a scheduled one: leave it alone.
    if (!row?.endsAt || !row.nextRunAt || !Number.isFinite(newStart.getTime())) continue;
    if (newStart.getTime() - now.getTime() < MIN_LEAD_MS) {
      changed = (await cancelPrepTask(deps, { ...routine, eventId })).cancelled || changed;
      continue;
    }
    const lead = Math.max(row.endsAt.getTime() - row.nextRunAt.getTime(), 0);
    const runAt = wakeTime(newStart, lead / 60_000, now);
    const { name, prompt } = prepContent(newStart, eventId, row.timezone);
    changed =
      (await deps.prisma.$transaction(async (tx) => {
        const updated = await tx.routine.updateMany({
          where: { id: row.id, runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } } },
          data: { name, prompt, nextRunAt: runAt, endsAt: newStart, active: true },
        });
        if (updated.count) await deps.jobs.enqueueIn(tx, routineWakeupJob(row.id, runAt));
        return updated.count > 0;
      })) || changed;
  }
  if (changed) await publishUpcoming(deps, routine.spaceId);
}

/**
 * A task woken at or after the start of the event it prepares for is dropped, not run: an
 * outage must not send a briefing for a meeting already under way. Returns whether it was.
 */
export async function dropExpiredTask(
  deps: TaskDeps,
  routine: {
    id: string;
    userId: string;
    spaceId: string;
    taskKey: string | null;
    endsAt: Date | null;
  },
  scheduledAt: Date,
  now = new Date(),
): Promise<boolean> {
  if (!routine.taskKey || !routine.endsAt || now.getTime() < routine.endsAt.getTime()) return false;
  const deleted = await deps.prisma.routine.deleteMany({
    where: {
      id: routine.id,
      userId: routine.userId,
      active: true,
      nextRunAt: scheduledAt,
      endsAt: routine.endsAt,
      runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } },
    },
  });
  if (deleted.count) await publishUpcoming(deps, routine.spaceId);
  return deleted.count > 0;
}

const STALE_TASK_MS = 7 * 86_400_000;

/** Removes tasks that failed to finish and have sat inactive for a week. */
export async function deleteStaleTasks(
  deps: Pick<TaskDeps, "prisma">,
  now = new Date(),
): Promise<number> {
  const stale = await deps.prisma.routine.findMany({
    where: {
      taskKey: { not: null },
      active: false,
      updatedAt: { lt: new Date(now.getTime() - STALE_TASK_MS) },
      runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } },
    },
    select: { id: true },
    take: 50,
  });
  if (!stale.length) return 0;
  const deleted = await deps.prisma.routine.deleteMany({
    where: {
      id: { in: stale.map((row) => row.id) },
      active: false,
      runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } },
    },
  });
  return deleted.count;
}
