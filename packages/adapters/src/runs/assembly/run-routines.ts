import type { JobPublisher } from "@rakazo/adapter-kit";
import {
  prepCheckJob,
  routineJobKey,
  routineRetryJob,
  routineWakeupJob,
  runContinueJob,
  TransientModelError,
} from "@rakazo/adapter-kit";
import { ROUTINE_WATCH_DEFAULT_MINUTES } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  displayName,
  expandSkillReferencesInPrompt,
  isOneShotRoutineCrons,
  nextRoutineRunDateAcross,
} from "@rakazo/core";
import {
  accountDeactivated,
  assignedRoutineWork,
  isUniqueViolation,
  JsonColumnMismatchError,
  MORNING_BRIEFING,
  readJsonColumn,
  SpaceDeletionInProgressError,
  spaceTakesWork,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import * as z from "zod";
import { SCRUB_RECHECK_MS } from "../../meeting-prep/note-scrub.js";
import { PREP_TOOL_SCOPE, prepFirstLook } from "../../meeting-prep/prep-delivery.js";
import { gatherPrepFacts } from "../../meeting-prep/prep-gather.js";
import { isPrepKey } from "../../meeting-prep/prep-source.js";
import { prepSpecialist } from "../../meeting-prep/prep-specialist.js";
import { routineRunModelPin } from "../../models/model-selection.js";
import { gatherBriefingFacts } from "../../morning-briefing/briefing-gather.js";
import { BRIEFING_TOOL_SCOPE, isBriefingRun } from "../../morning-briefing/briefing-run.js";
import { localDay } from "../../morning-briefing/briefing-window.js";
import {
  briefingTaskText,
  withoutBriefingText,
} from "../../morning-briefing/morning-briefing.prompt.js";
import { protectedComputerLifecycleRefusal } from "../../providers/computer/desktop/desktop-command-guard.js";
import {
  deletePrepRow,
  dropExpiredTask,
  publishUpcoming,
  rearmPrepRow,
} from "../../routines/chief-tasks.js";
import { findPendingRoutineTick, routineTimerNonce } from "../../routines/routine-coalescing.js";
import {
  deleteEndedRoutine,
  deleteSpentRoutine,
  endRoutinePastItsEnd,
  runBeforeEnd,
} from "../../routines/routine-end.js";
import { routineGroupThreadId } from "../../routines/routine-thread.js";
import {
  nextRoutineWatchAt,
  parseRoutineWatch,
  tickRoutineWatch,
} from "../../routines/routine-watch.js";
import { userTimeZone } from "../../routines/user-time-zone.js";
import { runToolScope } from "../../specialists/specialist-run-tools.js";
import { MAIL_TASKS_TOOL } from "../../tools/builtin-mail-tasks.tool-definition.js";
import { listAgentSkillRecords } from "../../tools/skill-tools.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { notifyRun } from "../lifecycle/run-notifications.js";
import { wakeRun } from "../wakeups/wake-run.js";

/** A routine run stopped by a transient model error gets one more try this much later. */
const ROUTINE_RETRY_DELAY_MS = 12 * 60_000;

/** The retry is skipped when the routine's next occurrence is this close; that run covers it. */
const ROUTINE_RETRY_NEXT_RUN_WINDOW_MS = 30 * 60_000;

export async function deferFutureRoutine(
  jobs: JobPublisher,
  routineId: string,
  scheduledAt: Date,
): Promise<boolean> {
  if (scheduledAt.getTime() <= Date.now() + 1_000) return false;
  await jobs.enqueue(routineWakeupJob(routineId, scheduledAt));
  return true;
}

function routineNextRunIsNear(nextRunAt: Date | null, retryAt: number): boolean {
  return Boolean(nextRunAt && nextRunAt.getTime() - retryAt <= ROUTINE_RETRY_NEXT_RUN_WINDOW_MS);
}

/**
 * Queue one later retry of a routine run that a transient model error stopped before it posted
 * a message or called a tool. Effects are keyed to their run, so a retry after either could
 * repeat them. A morning briefing may have called tools: they are reads, which repeat harmlessly,
 * except recording mail tasks, which a retry would word differently and list twice. Returns
 * whether a retry was queued.
 */
export async function scheduleRoutineRetry(
  deps: ExecutorDeps,
  run: {
    id: string;
    threadId: string;
    trigger: string;
    routineId: string | null;
    retryOfRunId: string | null;
    specialistToolScope?: unknown;
  },
  error: unknown,
): Promise<boolean> {
  if (
    run.trigger !== "routine" ||
    !run.routineId ||
    run.retryOfRunId ||
    !(error instanceof TransientModelError)
  ) {
    return false;
  }
  try {
    const retryAt = Date.now() + ROUTINE_RETRY_DELAY_MS;
    const [routine, toolCalls, botMessages] = await Promise.all([
      deps.prisma.routine.findUnique({
        where: { id: run.routineId },
        select: { nextRunAt: true, taskKey: true, builtin: true },
      }),
      deps.prisma.event.count({ where: { runId: run.id, type: "agent.tool.called" } }),
      deps.prisma.message.count({
        where: { threadId: run.threadId, runId: run.id, role: "bot" },
      }),
    ]);
    // A meeting preparation is not tried again 12 minutes on: the delivery check covers it now.
    const readOnlyBriefing =
      routine?.builtin === MORNING_BRIEFING &&
      isBriefingRun({ ...run, specialistToolScope: run.specialistToolScope ?? null }) &&
      !(toolCalls > 0 && (await recordedMailTasks(deps, run.id)));
    if (
      !routine ||
      isPrepKey(routine.taskKey) ||
      (toolCalls > 0 && !readOnlyBriefing) ||
      botMessages > 0
    )
      return false;
    if (routineNextRunIsNear(routine.nextRunAt, retryAt)) return false;
    await deps.jobs.enqueue(routineRetryJob(run.id, new Date(retryAt)));
    return true;
  } catch (scheduleError) {
    getLogger().error("routine retry schedule", scheduleError);
    return false;
  }
}

const ToolCalledPayload = z.object({ name: z.string() });

/** Whether a run recorded mail tasks. Payloads are sealed in storage, so names are read, not filtered on. */
async function recordedMailTasks(deps: ExecutorDeps, runId: string): Promise<boolean> {
  const calls = await deps.prisma.event.findMany({
    where: { runId, type: "agent.tool.called" },
    select: { id: true, payload: true },
  });
  return calls.some(
    ({ id, payload }) =>
      readJsonColumn(
        ToolCalledPayload,
        payload,
        { table: "events", column: "payload", id },
        "reject",
      ).name === MAIL_TASKS_TOOL,
  );
}

async function notifyFailedRoutineRun(
  deps: ExecutorDeps,
  failed: Parameters<typeof notifyRun>[1] & { error: string | null },
  options: { retryOnFailure?: boolean } = {},
) {
  const bot = await deps.prisma.bot.findUniqueOrThrow({
    where: { id: failed.botId },
    select: { name: true },
  });
  await notifyRun(
    deps,
    failed,
    {
      kind: "failure",
      title: `${displayName(bot.name, "Bot")} failed`,
      body: failed.error ?? "",
      botId: failed.botId,
      threadId: failed.threadId,
    },
    options,
  );
}

/** The occurrence after `scheduledAt` for a timed routine; null once a one-time one has fired. */
function nextScheduledRunAt(
  routine: { crons: string[]; timezone: string },
  scheduledAt: Date,
): Date | null {
  return isOneShotRoutineCrons(routine.crons)
    ? null
    : nextRoutineRunDateAcross(routine.crons, scheduledAt, new Date(Date.now()), routine.timezone);
}

/**
 * Moves a routine past an occurrence that runs nothing. A watch that no longer parses keeps the
 * default interval, so the normal path reports it once the routine runs again.
 */
async function skipOccurrence(
  deps: ExecutorDeps,
  routine: {
    id: string;
    crons: string[];
    timezone: string;
    watch: unknown;
  },
  scheduledAt: Date,
): Promise<void> {
  const nextRunAt =
    routine.watch == null
      ? nextScheduledRunAt(routine, scheduledAt)
      : nextRoutineWatchAt(
          parseRoutineWatch(routine.watch) ?? { everyMinutes: ROUTINE_WATCH_DEFAULT_MINUTES },
          new Date(Math.max(Date.now(), scheduledAt.getTime())),
        );
  const skipped = await deps.prisma.routine.updateMany({
    where: { id: routine.id, active: true, nextRunAt: scheduledAt },
    data: { nextRunAt, ...(nextRunAt ? {} : { active: false }) },
  });
  if (skipped.count && nextRunAt) await deps.jobs.enqueue(routineWakeupJob(routine.id, nextRunAt));
}

export async function wakeRoutine(deps: ExecutorDeps, routineId: string, scheduledFor: string) {
  const scheduledAt = new Date(scheduledFor);
  if (!Number.isFinite(scheduledAt.getTime())) return;
  const routine = await deps.prisma.routine.findUnique({
    where: { id: routineId },
    include: { space: { select: { deletingAt: true } } },
  });
  // A Space being deleted runs nothing; its routines resume if the deletion is called off.
  if (
    !routine?.active ||
    routine.space?.deletingAt ||
    routine.nextRunAt?.getTime() !== scheduledAt.getTime()
  )
    return;
  if (await deferFutureRoutine(deps.jobs, routineId, scheduledAt)) return;
  // A task's end is the start of the event it prepares for; a wake that late is dropped.
  if (await dropExpiredTask(deps, routine, scheduledAt)) return;
  if (routine.endsAt && scheduledAt.getTime() > routine.endsAt.getTime()) {
    await endRoutinePastItsEnd(deps, routine, scheduledAt);
    return;
  }
  if (await accountDeactivated(deps.prisma, routine.userId)) {
    // A deactivated owner's routine skips this occurrence without running. A recurring or
    // watching one keeps its schedule, so it runs again once the owner is back; a one-time
    // one is spent.
    await skipOccurrence(deps, routine, scheduledAt);
    return;
  }
  // A briefing for a day that has ended is worse than none: skip it, as for a deactivated owner.
  if (
    routine.builtin === MORNING_BRIEFING &&
    new Date() >= localDay(scheduledAt, routine.timezone).to
  ) {
    await skipOccurrence(deps, routine, scheduledAt);
    return;
  }
  const bot = await deps.prisma.bot.findUnique({
    where: { id: routine.botId },
    include: { thread: true },
  });
  if (bot?.archivedAt) {
    // Archiving pauses a bot's routines; re-pause one that slipped back to active.
    await deps.prisma.routine.updateMany({
      where: { id: routine.id, active: true },
      data: { active: false, nextRunAt: null, resumeOnRestore: true },
    });
    return;
  }
  if (!bot?.thread) return;
  const targetThreadId = await routineGroupThreadId(deps.prisma, routine, bot.id);
  const thread = targetThreadId ? { id: targetThreadId } : bot.thread;
  // A meeting preparation reads the meeting again first; only a meeting still on runs.
  const prep =
    isPrepKey(routine.taskKey) && routine.endsAt
      ? await gatherPrepFacts(deps, { ...routine, endsAt: routine.endsAt }, new Date())
      : null;
  if (prep && prep.kind !== "run") {
    const row = { ...routine, taskKey: routine.taskKey ?? "" };
    const changed =
      prep.kind === "delete"
        ? await deletePrepRow(deps, row)
        : await rearmPrepRow(
            deps,
            row,
            prep.start,
            await userTimeZone(deps.prisma, routine.userId),
            new Date(),
          );
    if (changed) await publishUpcoming(deps, routine.spaceId);
    return;
  }
  // A morning briefing reads today's calendar and mail first, with no model; whatever cannot be
  // read becomes a status in its note, so it always runs.
  const briefing =
    routine.builtin === MORNING_BRIEFING
      ? await gatherBriefingFacts(deps, routine, {
          threadId: thread.id,
          ownerUserId: bot.userId,
          scheduledAt,
          now: new Date(),
        })
      : null;
  const mcpEvent = parseRoutineWatch(routine.watch)?.mcpEvent;
  // A change trigger checks first, without a model; only news becomes a run.
  const watchTick =
    routine.watch == null
      ? null
      : await tickRoutineWatch(
          { ...deps, commandRefusal: protectedComputerLifecycleRefusal },
          routine,
          { threadId: thread.id, botId: bot.id },
          scheduledAt,
        );
  if (watchTick && !watchTick.run) return;
  // A schedule with no valid parseable cron among its crons (e.g. a
  // legacy row accepted before cron validation was added) fires the
  // already-due run once, then nextRunAt stays null and the routine
  // pauses rather than crash-looping the wakeup job.
  const nextRunAt = runBeforeEnd(
    watchTick?.run ? watchTick.nextRunAt : nextScheduledRunAt(routine, scheduledAt),
    routine.endsAt,
  );
  const lastRunBeforeEnd =
    routine.endsAt !== null && nextRunAt === null && !isOneShotRoutineCrons(routine.crons);
  const skillRecords = await listAgentSkillRecords(deps.prisma, {
    spaceId: routine.spaceId,
    userId: routine.userId,
  });
  const claimed = await deps.prisma.$transaction(async (tx) => {
    if (!(await spaceTakesWork(tx, routine.spaceId))) return null;
    // The owner is part of the claim: a routine taken over mid-check runs as no one stale.
    const updated = await tx.routine.updateMany({
      where: {
        id: routine.id,
        userId: routine.userId,
        active: true,
        nextRunAt: scheduledAt,
        endsAt: routine.endsAt,
        bot: { archivedAt: null },
      },
      data: {
        lastRunAt: new Date(),
        nextRunAt,
        ...(nextRunAt || lastRunBeforeEnd ? {} : { active: false }),
        ...(watchTick?.run ? { watchState: watchTick.state } : {}),
      },
    });
    if (updated.count !== 1) return null;
    if (
      watchTick?.run &&
      watchTick.state.mcp &&
      mcpEvent &&
      !(await deps.mcpEvents?.stillAuthorized(
        tx,
        routine,
        mcpEvent.serverId,
        watchTick.state.mcp.revision,
      ))
    ) {
      // Retry the same wakeup so it reads the new connection or reports lost access.
      throw new Error("MCP event access changed during the routine check.");
    }
    // The claim locks the row, so the prompt and the model are the versions
    // committed when it fired; a prompt edit that lands while the tick gathers
    // its context must not pair with the newer model. Skill expansion runs on
    // the already-loaded list.
    const current = await tx.routine.findUnique({
      where: { id: routine.id },
      select: {
        prompt: true,
        modelProvider: true,
        modelId: true,
        thinkingLevel: true,
        specialistProfileId: true,
      },
    });
    if (!current) return null;
    // Preparations already on the calendar at upgrade time also get an assignee.
    const specialistProfileId =
      current.specialistProfileId ?? (prep ? (await prepSpecialist(tx, routine)).id : null);
    const routinePrompt =
      expandSkillReferencesInPrompt(current.prompt, skillRecords) +
      (watchTick?.run ? watchTick.note : "") +
      (prep?.note ?? "") +
      (briefing ? briefingTaskText(briefing.note) : "");
    const timerTick = routine.watch == null && !isOneShotRoutineCrons(routine.crons);
    const timerNonce = timerTick ? routineTimerNonce(routine.id, scheduledFor) : undefined;
    if (timerNonce) {
      const pending = await findPendingRoutineTick(tx, {
        routineId: routine.id,
        spaceId: routine.spaceId,
        botId: bot.id,
        userId: routine.userId,
        threadId: thread.id,
        prompt: routinePrompt,
        specialistProfileId,
        ...routineRunModelPin(current),
      });
      if (pending) return { ...pending, coalesced: true };
      // Check after coalescing: a queued tick can be claimed while the lookup tries to reuse it.
      // It still owns this timer's work until it finishes or its question is answered and resumed.
      const timer = {
        routineId: routine.id,
        userId: routine.userId,
        trigger: "routine",
        clientNonce: { startsWith: routineTimerNonce(routine.id, "") },
      };
      const activeTick = await tx.run.findFirst({
        where: { ...timer, status: { in: [...ACTIVE_RUN_STATUSES] } },
        select: { id: true },
      });
      if (activeTick) return "skipped" as const;
      // The dispatcher finishes at handoff. The same tick owns the timer until its
      // specialist returns and the Chief finishes presenting the result.
      const previous = await tx.run.findFirst({
        where: timer,
        orderBy: { createdAt: "desc" },
        select: { id: true, specialistProfileId: true },
      });
      if (previous?.specialistProfileId) {
        const work = (await assignedRoutineWork(tx, routine, [previous])).get(previous.id);
        if (
          work &&
          ((!work.helper.botOutcomeReturnedAt && work.helper.status !== "cancelled") ||
            ACTIVE_RUN_STATUSES.some((status) => status === work.result?.status))
        )
          return "skipped" as const;
      }
      // An edit racing an earlier tick can rewind the schedule onto an occurrence that already ran.
      const fired = await tx.run.findUnique({
        where: { spaceId_clientNonce: { spaceId: routine.spaceId, clientNonce: timerNonce } },
        select: { id: true },
      });
      if (fired) return "skipped" as const;
    }
    const task = await tx.task.create({
      data: {
        spaceId: routine.spaceId,
        botId: bot.id,
        threadId: thread.id,
        userId: routine.userId,
        prompt: routinePrompt,
        status: "queued",
      },
    });
    const run = await tx.run.create({
      data: {
        spaceId: routine.spaceId,
        botId: bot.id,
        threadId: thread.id,
        taskId: task.id,
        userId: routine.userId,
        status: "queued",
        trigger: "routine",
        routineId: routine.id,
        clientNonce: timerNonce,
        specialistProfileId,
        ...routineRunModelPin(current),
        ...(prep
          ? { specialistToolScope: [...PREP_TOOL_SCOPE] }
          : briefing
            ? { specialistToolScope: [...BRIEFING_TOOL_SCOPE] }
            : {}),
      },
    });
    // The backup that makes sure a reminder reaches the owner if the run does not deliver one.
    if (prep && routine.endsAt)
      await deps.jobs.enqueueIn(
        tx,
        prepCheckJob(routine.id, prepFirstLook(new Date(), routine.endsAt)),
      );
    // The backup that clears the briefing's outside text and answers a run that posted nothing.
    if (briefing)
      await deps.jobs.enqueueIn(
        tx,
        prepCheckJob(routine.id, new Date(Date.now() + SCRUB_RECHECK_MS)),
      );
    return { ...run, coalesced: false };
  });
  if (!claimed) return;
  // A claimed task leaves Coming up now, not when its run finishes.
  if (routine.taskKey) await publishUpcoming(deps, routine.spaceId);
  if (claimed === "skipped") {
    if (nextRunAt) await deps.jobs.enqueue(routineWakeupJob(routine.id, nextRunAt));
    else if (routine.endsAt) {
      await deleteSpentRoutine(deps, {
        spaceId: routine.spaceId,
        routineId: routine.id,
        userId: routine.userId,
      });
    }
    return;
  }
  if ("cancelledEvents" in claimed && claimed.cancelledEvents) {
    for (const event of claimed.cancelledEvents) {
      await deps.events.notify(event.threadId, event.seq);
    }
  }
  // Enqueue continuation first so a thread-signal failure cannot strand the run.
  await wakeRun(deps.jobs, claimed.id, { keepExisting: claimed.coalesced });
  if (claimed.coalesced) {
    getLogger().info("routine.coalesced", {
      "routine.id": routine.id,
      "run.id": claimed.id,
    });
  }
  try {
    if (!claimed.coalesced)
      await deps.events.append({
        spaceId: routine.spaceId,
        threadId: thread.id,
        botId: bot.id,
        type: "routine.fired",
        runId: claimed.id,
        payload: { routineId: routine.id, scheduledFor },
      });
  } catch {
    // Best effort: the run is already queued.
  }
  if (nextRunAt) {
    await deps.jobs.enqueue(routineWakeupJob(routine.id, nextRunAt));
  } else {
    try {
      await deps.jobs.cancel(routineJobKey(routine.id));
    } catch {
      // Best effort: the run is already queued for continuation.
    }
  }
}

export async function notifyRoutineRetryAttemptsExhausted(deps: ExecutorDeps, runId: string) {
  const failed = await deps.prisma.run.findUnique({ where: { id: runId } });
  if (
    !failed?.routineId ||
    failed.trigger !== "routine" ||
    failed.status !== "failed" ||
    failed.retryOfRunId
  ) {
    return;
  }
  const supersedingRun = await deps.prisma.run.findFirst({
    where: {
      OR: [
        { retryOfRunId: failed.id },
        { routineId: failed.routineId, createdAt: { gt: failed.createdAt } },
      ],
    },
    select: { id: true },
  });
  if (supersedingRun) return;
  await notifyFailedRoutineRun(deps, failed, { retryOnFailure: true });
  await deleteEndedRoutine(deps, failed);
}

export async function retryRoutineRun(deps: ExecutorDeps, runId: string) {
  const failed = await deps.prisma.run.findUnique({ where: { id: runId } });
  if (
    !failed?.routineId ||
    failed.trigger !== "routine" ||
    failed.status !== "failed" ||
    failed.retryOfRunId
  ) {
    return;
  }
  const routine = await deps.prisma.routine.findUnique({
    where: { id: failed.routineId },
    select: {
      active: true,
      crons: true,
      nextRunAt: true,
      userId: true,
      builtin: true,
      timezone: true,
      bot: { select: { archivedAt: true, userId: true } },
      space: { select: { deletingAt: true } },
    },
  });
  // As in wakeRoutine: a Space being deleted runs nothing.
  if (routine?.space?.deletingAt) return;
  const laterRun = await deps.prisma.run.findFirst({
    where: { routineId: failed.routineId, createdAt: { gt: failed.createdAt } },
    select: { id: true },
  });
  if (laterRun) return;
  const notifyAbandonedRetry = async () => {
    await notifyFailedRoutineRun(deps, failed, { retryOnFailure: true });
    await deleteEndedRoutine(deps, failed);
  };
  if (routine && routineNextRunIsNear(routine.nextRunAt, Date.now())) {
    await notifyAbandonedRetry();
    return;
  }
  // A one-time routine turns itself off when it fires, so only a recurring one counts as paused.
  // A routine someone else has since taken over must not retry on its former owner's accounts.
  if (
    !routine ||
    routine.userId !== failed.userId ||
    (!routine.active && !isOneShotRoutineCrons(routine.crons)) ||
    routine.bot.archivedAt
  ) {
    await notifyAbandonedRetry();
    return;
  }
  const task = await deps.prisma.task.findUnique({
    where: { id: failed.taskId },
    select: { prompt: true },
  });
  if (!task) {
    await notifyAbandonedRetry();
    return;
  }
  // The scope is what keeps outside text harmless, so a retry never runs without the failed run's.
  let scope: string[] | null;
  try {
    scope = runToolScope(failed);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    await notifyAbandonedRetry();
    return;
  }
  // A briefing retry reads the day again, so mail that arrived since counts, unless its day is over.
  let prompt = task.prompt;
  const briefingRetry = routine.builtin === MORNING_BRIEFING && isBriefingRun(failed);
  if (briefingRetry) {
    if (new Date() >= localDay(failed.createdAt, routine.timezone).to) {
      await notifyAbandonedRetry();
      return;
    }
    const { note } = await gatherBriefingFacts(
      deps,
      {
        id: failed.routineId,
        spaceId: failed.spaceId,
        userId: failed.userId,
        botId: failed.botId,
        timezone: routine.timezone,
      },
      {
        threadId: failed.threadId,
        ownerUserId: routine.bot.userId,
        scheduledAt: failed.createdAt,
        now: new Date(),
      },
    );
    prompt = withoutBriefingText(task.prompt) + briefingTaskText(note);
  }
  let retry: { id: string; taskId: string } | null;
  try {
    retry = await deps.prisma.$transaction(async (tx) => {
      if (!(await spaceTakesWork(tx, failed.spaceId))) throw new SpaceDeletionInProgressError();
      // Claim the still-eligible routine without changing its state. One-shot routines
      // may already be inactive; match their crons so an edit cannot revive a paused routine.
      const claimed = await tx.routine.updateMany({
        where: {
          id: failed.routineId!,
          userId: failed.userId,
          active: routine.active,
          ...(!routine.active ? { crons: { equals: routine.crons } } : {}),
          bot: { archivedAt: null },
        },
        data: { active: routine.active },
      });
      if (claimed.count !== 1) return null;
      const laterRun = await tx.run.findFirst({
        where: { routineId: failed.routineId!, createdAt: { gt: failed.createdAt } },
        select: { id: true },
      });
      if (laterRun) return null;
      const targetThread = await tx.thread.findFirst({
        where: {
          id: failed.threadId,
          spaceId: failed.spaceId,
          OR: [
            { botId: failed.botId },
            {
              group: {
                archivedAt: null,
                members: { some: { botId: failed.botId } },
              },
            },
          ],
        },
        select: { id: true },
      });
      if (!targetThread) return null;
      const retryTask = await tx.task.create({
        data: {
          spaceId: failed.spaceId,
          botId: failed.botId,
          threadId: failed.threadId,
          userId: failed.userId,
          prompt,
          status: "queued",
        },
      });
      // The backup that clears the fresh note once the retry ends.
      if (briefingRetry)
        await deps.jobs.enqueueIn(
          tx,
          prepCheckJob(failed.routineId!, new Date(Date.now() + SCRUB_RECHECK_MS)),
        );
      return tx.run.create({
        data: {
          spaceId: failed.spaceId,
          botId: failed.botId,
          threadId: failed.threadId,
          taskId: retryTask.id,
          userId: failed.userId,
          status: "queued",
          trigger: "routine",
          routineId: failed.routineId,
          retryOfRunId: failed.id,
          specialistProfileId: failed.specialistProfileId,
          ...(scope ? { specialistToolScope: [...scope] } : {}),
          ...(failed.modelPinned
            ? {
                modelProvider: failed.modelProvider,
                modelId: failed.modelId,
                thinkingLevel: failed.thinkingLevel,
                modelPinned: true,
              }
            : {}),
        },
      });
    });
  } catch (error) {
    // retryOfRunId is unique: another delivery of this job already queued the retry.
    if (isUniqueViolation(error)) return;
    if (error instanceof SpaceDeletionInProgressError) return;
    throw error;
  }
  if (!retry) {
    const laterRun = await deps.prisma.run.findFirst({
      where: { routineId: failed.routineId, createdAt: { gt: failed.createdAt } },
      select: { id: true },
    });
    if (laterRun) return;
    await notifyAbandonedRetry();
    return;
  }
  try {
    await deps.jobs.enqueue(runContinueJob(retry.id));
  } catch (error) {
    // Remove the retry so the job queue's own retry of this job can queue it again.
    const queuedRetry = retry;
    await deps.prisma.$transaction(async (tx) => {
      const removed = await tx.run.deleteMany({
        where: { id: queuedRetry.id, status: "queued" },
      });
      if (removed.count === 1) {
        await tx.task.deleteMany({ where: { id: queuedRetry.taskId, status: "queued" } });
      }
    });
    throw error;
  }
}
