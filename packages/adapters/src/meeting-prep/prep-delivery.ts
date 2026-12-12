import { prepCheckJob } from "@rakazo/adapter-kit";
import {
  ASSIGNED_HELPER_NONCE_PREFIX,
  isScheduledResultRun,
  stuckWorkStatusMessages,
} from "@rakazo/core";
import { assignedRoutineWork, MORNING_BRIEFING } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import {
  checkBriefingScrub,
  hasBriefingScope,
  isBriefingRun,
} from "../morning-briefing/briefing-run.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { scopeIs } from "../specialists/specialist-run-tools.js";
import { PREP_NOTE_START, withoutPrepNote } from "./meeting-prep.prompt.js";
import type { RunRef } from "./note-scrub.js";
import { ACTIVE_STATUSES, SCRUB_RECHECK_MS, scrubHorizon, scrubTaskNotes } from "./note-scrub.js";
import { postOwnerFallback } from "./owner-fallback.js";
import { prepFallbackNonce, prepFallbackText } from "./prep-fallback.js";
import { PREP_MEMORY_READS, PREP_TOOL_SCOPE } from "./prep-scope.js";
import { isPrepKey } from "./prep-source.js";

export { PREP_TOOL_SCOPE };

/** compat-shim(after v0.16.0): in-flight preparations with only the earlier memory tools. */
const hasPrepScope = (run: RunRef) =>
  scopeIs(run, PREP_TOOL_SCOPE) || scopeIs(run, PREP_MEMORY_READS);

/** The first look at a claimed preparation: later, so a healthy slow run is left alone. */
const FIRST_LOOK_MS = 6 * 60_000;
/** Within this long of the start, a run still going no longer holds back the reminder. */
const FINAL_MARGIN_MS = 2 * 60_000;
const RECHECK_MS = 60_000;
/** The claim stamps the row and creates the run in one step; this covers clock difference. */
const CLAIM_SKEW_MS = 30_000;
const SOONEST_MS = 5_000;

/** When the backup check of a just-claimed preparation first looks. */
export function prepFirstLook(claimedAt: Date, endsAt: Date): Date {
  return new Date(
    Math.max(
      claimedAt.getTime() + SOONEST_MS,
      Math.min(claimedAt.getTime() + FIRST_LOOK_MS, endsAt.getTime() - 30_000),
    ),
  );
}

/** A preparation run carries exactly the preparation tool scope, also after its routine was deleted. */
export function isPrepRun(run: RunRef): boolean {
  return run.trigger === "routine" && hasPrepScope(run);
}

/**
 * A run whose message carries facts about people and mail, so only the owner's devices hear of it:
 * a briefing or preparation, and the follow-up that brings back a report from a helper one started.
 */
export function isOwnerOnlyRun(run: RunRef & { clientNonce?: string | null }): boolean {
  return (
    isPrepRun(run) ||
    isBriefingRun(run) ||
    (isScheduledResultRun(run) && (hasPrepScope(run) || hasBriefingScope(run)))
  );
}

const scrubPrepNotes = (prisma: Pick<ExecutorDeps["prisma"], "task">, taskIds: readonly string[]) =>
  scrubTaskNotes(prisma, taskIds, { start: PREP_NOTE_START, without: withoutPrepNote });

/**
 * A preparation run finished or failed. The outside text it was started with is not kept, and
 * the delivery check runs now instead of at its backup time. A run that ends any other way is
 * scrubbed by that check.
 */
export async function endPrepRun(
  deps: Pick<ExecutorDeps, "prisma" | "jobs">,
  run: RunRef & { taskId: string; clientNonce?: string | null; delegatedFromRunId?: string | null },
): Promise<void> {
  const assigned = run.clientNonce?.startsWith(ASSIGNED_HELPER_NONCE_PREFIX);
  if (!isPrepRun(run) && !assigned) return;
  await bestEffort(
    "end a preparation run",
    (async () => {
      const parent =
        assigned && run.delegatedFromRunId
          ? await deps.prisma.run.findUnique({
              where: { id: run.delegatedFromRunId },
              select: { id: true, trigger: true, routineId: true, specialistToolScope: true },
            })
          : run;
      if (!parent || !isPrepRun(parent)) return;
      const { routineId } = parent;
      await scrubPrepNotes(deps.prisma, [run.taskId]);
      if (routineId) await deps.jobs.enqueue(prepCheckJob(routineId, new Date()));
    })(),
  );
}

/**
 * Every run of a preparation routine ends with its outside text removed, however it ends. A run
 * that completes or fails does it itself; any other end (a stop, or expiry as stuck work) is
 * found here, so while a run is still active this check looks again, until it ends or would long
 * have been expired.
 */
export async function checkPrepDelivery(
  deps: ExecutorDeps,
  routineId: string,
  now = new Date(),
): Promise<void> {
  const routine = await deps.prisma.routine.findUnique({
    where: { id: routineId },
    select: {
      spaceId: true,
      userId: true,
      botId: true,
      threadId: true,
      taskKey: true,
      builtin: true,
      endsAt: true,
      lastRunAt: true,
      timezone: true,
    },
  });
  if (routine?.builtin === MORNING_BRIEFING) return checkBriefingScrub(deps, routineId, now);
  if (!routine || !isPrepKey(routine.taskKey)) return;
  const dispatches = await deps.prisma.run.findMany({
    where: { routineId },
    select: {
      id: true,
      taskId: true,
      status: true,
      error: true,
      createdAt: true,
      specialistProfileId: true,
    },
  });
  const work = await assignedRoutineWork(deps.prisma, routine, dispatches);
  const all = [...dispatches, ...Array.from(work.values(), ({ helper }) => helper)];
  await scrubPrepNotes(
    deps.prisma,
    all.filter((run) => !ACTIVE_STATUSES.has(run.status)).map((run) => run.taskId),
  );
  // A successful handoff is not delivery. Only the Chief's reply can replace the reminder.
  // Keep the firing time on each stage so a moved meeting cannot inherit an old report.
  const deliveries = dispatches.map((run) => {
    const assignment = work.get(run.id);
    if (!assignment || run.status === "cancelled") return run;
    const { helper, result } = assignment;
    if (helper.status === "failed") return { ...helper, createdAt: run.createdAt };
    if (result)
      return {
        ...result,
        status:
          assignment.reportedFailure && result.status === "completed" ? "failed" : result.status,
        createdAt: run.createdAt,
      };
    return {
      ...helper,
      createdAt: run.createdAt,
      status:
        helper.status === "cancelled" || helper.botOutcomeReturnedAt ? helper.status : "running",
    };
  });
  const rechecked = await deliverPrepReminder(deps, routineId, routine, deliveries, now);
  const horizon = scrubHorizon(now);
  if (
    !rechecked &&
    all.some((run) => ACTIVE_STATUSES.has(run.status) && run.createdAt.getTime() > horizon)
  )
    await deps.jobs.enqueue(prepCheckJob(routineId, new Date(now.getTime() + SCRUB_RECHECK_MS)));
}

type PrepRoutine = {
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string | null;
  endsAt: Date | null;
  lastRunAt: Date | null;
  timezone: string;
};

/**
 * The guarantee behind the preparation: if no briefing reached the owner by the time it matters,
 * the code posts a short reminder, once for each firing. It waits while a run is healthy and
 * posts at the latest two minutes before the start. A meeting that has begun gets nothing, nor
 * does a firing the owner stopped on purpose. Returns whether it queued the next delivery check.
 */
async function deliverPrepReminder(
  deps: ExecutorDeps,
  routineId: string,
  routine: PrepRoutine,
  all: ReadonlyArray<{ id: string; status: string; error: string | null; createdAt: Date }>,
  now: Date,
): Promise<boolean> {
  // A row armed again for a moved meeting has no claim yet, so a check of its earlier firing is stale.
  if (!routine.endsAt || !routine.threadId || !routine.lastRunAt) return false;
  const { endsAt, threadId, lastRunAt } = routine;
  // Only runs of the latest firing count: a meeting that moved after its briefing fires again.
  const since = lastRunAt.getTime() - CLAIM_SKEW_MS;
  const runs = all.filter((run) => run.createdAt.getTime() >= since);
  if (now.getTime() >= endsAt.getTime()) return false;
  const stuck = stuckWorkStatusMessages();
  if (runs.some((run) => run.status === "cancelled" && !stuck.includes(run.error ?? "")))
    return false;
  const deadline = new Date(endsAt.getTime() - FINAL_MARGIN_MS);
  if (runs.some((run) => ACTIVE_STATUSES.has(run.status)) && now < deadline) {
    await deps.jobs.enqueue(
      prepCheckJob(routineId, new Date(Math.min(now.getTime() + RECHECK_MS, deadline.getTime()))),
    );
    return true;
  }
  // A failed run's partial reply stays in the chat, so only a completed run's message counts.
  const completed = runs.filter((run) => run.status === "completed").map((run) => run.id);
  if (completed.length) {
    const delivered = await deps.prisma.message.count({
      where: { threadId, role: "bot", runId: { in: completed } },
    });
    if (delivered > 0) return false;
  }
  await postOwnerFallback(
    deps,
    { ...routine, threadId },
    {
      text: prepFallbackText(endsAt, routine.timezone),
      nonce: `${prepFallbackNonce(routineId)}:${lastRunAt.getTime()}`,
    },
  );
  return false;
}
