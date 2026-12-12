import type { JobPublisher } from "@rakazo/adapter-kit";
import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import { ACTIVE_RUN_STATUSES, ClientError, ONCE_ROUTINE_CRON } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { isUniqueViolation, readJsonColumn } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { advisoryLock } from "../locks/advisory-lock.js";
import { prepPrompt } from "../meeting-prep/meeting-prep.prompt.js";
import { briefingOutdated, prepWakeTime } from "../meeting-prep/prep-eligibility.js";
import type { PrepSource } from "../meeting-prep/prep-source.js";
import {
  eventKeyPart,
  PREP_PREFIX,
  PrepStateSchema,
  prepKey,
  prepState,
} from "../meeting-prep/prep-source.js";
import { prepSpecialist } from "../meeting-prep/prep-specialist.js";

/** What the Chief's own scheduled work needs: rows, their wake-up jobs, and the list signal. */
export type TaskDeps = {
  prisma: PrismaClient;
  jobs: JobPublisher;
  events: Pick<ThreadEvents, "publishSpaceChange">;
};

export const MAX_OPEN_TASKS = 50;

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

/** The row columns a write compares against, so it matches nothing once a claim has changed them. */
export type PrepRow = {
  id: string;
  userId: string;
  botId: string;
  taskKey: string;
  nextRunAt: Date | null;
  endsAt: Date | null;
};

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

function prepContent(start: Date, timeZone: string) {
  const local = new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "full",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(start);
  return {
    name: prepName(start, timeZone),
    prompt: prepPrompt({ local: `${local}, ${timeZone}` }),
  };
}

/** Signals that Coming up changed, so an open list re-reads. */
export const publishUpcoming = (deps: Pick<TaskDeps, "events">, spaceId: string) =>
  bestEffort("publish upcoming change", deps.events.publishSpaceChange?.(spaceId, "routines"));

const lockKey = (row: Pick<PrepRow, "userId" | "botId" | "taskKey">) =>
  `${row.userId}:${row.botId}:${row.taskKey}`;

const noActiveRun = { runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } } };

/**
 * Makes the one preparation for an event if there is none and the watch that read it is still
 * on. Whatever exists, active, spent or skipped, is left alone. The row and its wake-up job commit together.
 */
export async function createPrepRow(
  deps: TaskDeps,
  input: {
    spaceId: string;
    botId: string;
    userId: string;
    threadId: string;
    /** The calendar watch that read the meeting; the row is made only while it is still on. */
    watchId: string;
    source: PrepSource;
    start: Date;
    timeZone: string;
  },
  now: Date,
): Promise<"created" | "exists" | "full" | "unwatched"> {
  const taskKey = prepKey(input.source, input.source.eventId);
  const runAt = prepWakeTime(input.start, now);
  const { name, prompt } = prepContent(input.start, input.timeZone);
  let createdSpecialist = false;
  try {
    const result = await deps.prisma.$transaction(async (tx) => {
      await advisoryLock(tx, "wake_task", lockKey({ ...input, taskKey }));
      const existing = await tx.routine.findFirst({
        where: { userId: input.userId, botId: input.botId, taskKey },
        select: { id: true },
      });
      if (existing) return "exists" as const;
      // A share lock serialises this against the switch being turned off, which deletes the watch
      // and the preparations in one transaction: one of the two sees the other's result.
      const watch = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM routines WHERE id = ${input.watchId} AND active FOR SHARE`;
      if (!watch.length) return "unwatched" as const;
      const open = await tx.routine.count({
        where: { userId: input.userId, botId: input.botId, taskKey: { not: null }, active: true },
      });
      if (open >= MAX_OPEN_TASKS) return "full" as const;
      const specialist = await prepSpecialist(tx, input);
      createdSpecialist = specialist.created;
      const row = await tx.routine.create({
        data: {
          specialistProfileId: specialist.id,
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
          spaceId: input.spaceId,
          botId: input.botId,
          userId: input.userId,
          taskKey,
          watchState: prepState(input.source),
        },
      });
      await deps.jobs.enqueueIn(tx, routineWakeupJob(row.id, runAt));
      return "created" as const;
    });
    if (createdSpecialist) {
      await bestEffort(
        "publish meeting specialist",
        deps.events.publishSpaceChange?.(input.spaceId, "specialists"),
      );
    }
    return result;
  } catch (error) {
    // Another writer made the same row between the check and the insert.
    if (isUniqueViolation(error)) return "exists";
    throw error;
  }
}

/**
 * Moves a preparation to a new start. It matches only the row as it was read, so a claim that
 * landed in between leaves the spent row as it is and nothing is armed twice. A spent one (it
 * fired, so it is inactive with a last run) is armed again for the new start, unless the meeting only
 * slipped around the slot it was briefed for, when just its start is recorded; one the owner
 * skipped has no last run and is never touched.
 */
export async function rearmPrepRow(
  deps: Pick<TaskDeps, "prisma" | "jobs">,
  row: PrepRow,
  newStart: Date,
  timeZone: string,
  now: Date,
  options: { spent?: boolean } = {},
): Promise<boolean> {
  const runAt = prepWakeTime(newStart, now);
  const { name, prompt } = prepContent(newStart, timeZone);
  return deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "wake_task", lockKey(row));
    if (options.spent && !briefingOutdated(row.endsAt, newStart)) {
      // The briefing was given for about this slot: only the recorded start follows the meeting.
      await tx.routine.updateMany({
        where: { id: row.id, active: false, lastRunAt: { not: null }, endsAt: row.endsAt },
        data: { endsAt: newStart },
      });
      return false;
    }
    const updated = await tx.routine.updateMany({
      where: {
        id: row.id,
        ...(options.spent ? { active: false, lastRunAt: { not: null } } : { active: true }),
        nextRunAt: row.nextRunAt,
        endsAt: row.endsAt,
        ...noActiveRun,
      },
      data: {
        name,
        prompt,
        nextRunAt: runAt,
        endsAt: newStart,
        ...(options.spent ? { active: true, lastRunAt: null } : {}),
      },
    });
    if (updated.count !== 1) return false;
    await deps.jobs.enqueueIn(tx, routineWakeupJob(row.id, runAt));
    return true;
  });
}

/** Removes an active preparation the calendar no longer calls for, under the same match as a re-arm. */
export async function deletePrepRow(
  deps: Pick<TaskDeps, "prisma" | "jobs">,
  row: PrepRow,
): Promise<boolean> {
  return deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "wake_task", lockKey(row));
    const deleted = await tx.routine.deleteMany({
      where: {
        id: row.id,
        active: true,
        nextRunAt: row.nextRunAt,
        endsAt: row.endsAt,
        ...noActiveRun,
      },
    });
    if (deleted.count !== 1) return false;
    await deps.jobs.cancelIn(tx, routineJobKey(row.id));
    return true;
  });
}

type Skipped = { found: boolean; running: boolean; skipped: boolean; spaceId?: string };

/**
 * The owner's "not this one": the row stays as an inactive tombstone under the same key, so the
 * next calendar check does not make it again. Skipping one already handled is not an error.
 */
async function skipTask(
  deps: Pick<TaskDeps, "prisma" | "jobs">,
  where: { id?: string; userId: string; botId: string; taskKey?: string },
): Promise<Skipped> {
  return deps.prisma.$transaction(async (tx) => {
    const row = await tx.routine.findFirst({
      where: { ...where, taskKey: where.taskKey ?? { not: null } },
      select: { id: true, spaceId: true, active: true },
    });
    if (!row) return { found: false, running: false, skipped: false };
    if (!row.active) return { found: true, running: false, skipped: false, spaceId: row.spaceId };
    const updated = await tx.routine.updateMany({
      where: { id: row.id, active: true, ...noActiveRun },
      data: { active: false, nextRunAt: null },
    });
    if (updated.count !== 1)
      return { found: true, running: true, skipped: false, spaceId: row.spaceId };
    await deps.jobs.cancelIn(tx, routineJobKey(row.id));
    return { found: true, running: false, skipped: true, spaceId: row.spaceId };
  });
}

/** Skips the preparation for an event on any calendar app. An event with none is not an error. */
export async function skipPrepTask(
  deps: TaskDeps,
  input: { userId: string; botId: string; eventId: string },
): Promise<{ cancelled: boolean }> {
  const rows = await deps.prisma.routine.findMany({
    where: {
      userId: input.userId,
      botId: input.botId,
      active: true,
      taskKey: { startsWith: PREP_PREFIX, endsWith: `:${eventKeyPart(input.eventId)}` },
    },
    select: { id: true },
    take: MAX_OPEN_TASKS,
  });
  let cancelled = false;
  for (const { id } of rows) {
    const result = await skipTask(deps, { id, userId: input.userId, botId: input.botId });
    if (result.skipped && result.spaceId) {
      cancelled = true;
      await publishUpcoming(deps, result.spaceId);
    }
  }
  return { cancelled };
}

/** Skips a task the viewer sees under Coming up. */
export async function cancelUpcoming(
  deps: TaskDeps,
  input: { id: string; userId: string; botId: string },
): Promise<void> {
  const result = await skipTask(deps, input);
  if (!result.found) throw new TaskNotFoundError();
  if (result.running) throw new TaskRunningError();
  if (result.skipped && result.spaceId) await publishUpcoming(deps, result.spaceId);
}

/** The Chief's active preparations, as `wake list` shows them. Rows whose source is unreadable are left out. */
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
    select: { id: true, nextRunAt: true, name: true, watchState: true },
  });
  return rows.flatMap((row) => {
    const state = readJsonColumn(
      PrepStateSchema.nullable(),
      row.watchState,
      { table: "routines", column: "watchState", id: row.id },
      { fallback: null },
    );
    return state && row.nextRunAt
      ? [{ eventId: state.prep.eventId, runAt: row.nextRunAt.toISOString(), name: row.name }]
      : [];
  });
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
      ...noActiveRun,
    },
  });
  if (deleted.count) await publishUpcoming(deps, routine.spaceId);
  return deleted.count > 0;
}

const STALE_TASK_MS = 7 * 86_400_000;

/** Removes tasks that are spent or skipped, or failed to finish, a week after they went inactive. */
export async function deleteStaleTasks(
  deps: Pick<TaskDeps, "prisma">,
  now = new Date(),
): Promise<number> {
  const stale = await deps.prisma.routine.findMany({
    where: {
      taskKey: { not: null },
      active: false,
      updatedAt: { lt: new Date(now.getTime() - STALE_TASK_MS) },
      ...noActiveRun,
    },
    select: { id: true },
    take: 50,
  });
  if (!stale.length) return 0;
  const deleted = await deps.prisma.routine.deleteMany({
    where: { id: { in: stale.map((row) => row.id) }, active: false, ...noActiveRun },
  });
  return deleted.count;
}
