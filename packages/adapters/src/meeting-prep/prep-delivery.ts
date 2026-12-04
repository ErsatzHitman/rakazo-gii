import { prepCheckJob } from "@rakazo/adapter-kit";
import {
  ACTIVE_RUN_STATUSES,
  displayName,
  stuckWorkStatusMessages,
  waitExpireAfterMs,
} from "@rakazo/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  isUniqueViolation,
  JsonColumnMismatchError,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { notifyRun } from "../runs/lifecycle/run-notifications.js";
import { runToolScope } from "../specialists/specialist-run-tools.js";
import { PREP_NOTE_START, withoutPrepNote } from "./meeting-prep.prompt.js";
import { prepFallbackNonce, prepFallbackText } from "./prep-fallback.js";
import { isPrepKey } from "./prep-source.js";

/**
 * The tools a preparation run may use: reads of memory, notes, past chats and the scratchpad. It cannot
 * send, schedule, browse or change anything, and nobody is there to answer a question.
 */
export const PREP_TOOL_SCOPE: readonly string[] = [
  "recall_memory",
  "reflect_memory",
  "search_history",
  "read_history",
  "scratchpad_list",
  "look_up_notes",
];

/** The first look at a claimed preparation: later, so a healthy slow run is left alone. */
const FIRST_LOOK_MS = 6 * 60_000;
/** Within this long of the start, a run still going no longer holds back the reminder. */
const FINAL_MARGIN_MS = 2 * 60_000;
const RECHECK_MS = 60_000;
/** The claim stamps the row and creates the run in one step; this covers clock difference. */
const CLAIM_SKEW_MS = 30_000;
const SOONEST_MS = 5_000;
/** How often a run still going after the delivery check is looked at again, to clear its text. */
const SCRUB_RECHECK_MS = 15 * 60_000;
/** Past the longest a run can sit before it is cancelled as stuck, nothing is left to wait for. */
const SCRUB_GRACE_MS = 60 * 60_000;
const ACTIVE_STATUSES = new Set<string>(ACTIVE_RUN_STATUSES);

/** When the backup check of a just-claimed preparation first looks. */
export function prepFirstLook(claimedAt: Date, endsAt: Date): Date {
  return new Date(
    Math.max(
      claimedAt.getTime() + SOONEST_MS,
      Math.min(claimedAt.getTime() + FIRST_LOOK_MS, endsAt.getTime() - 30_000),
    ),
  );
}

type RunRef = {
  id: string;
  trigger: string;
  routineId: string | null;
  specialistToolScope: unknown;
};

/** A preparation run carries exactly the preparation tool scope. */
export function isPrepRun(run: RunRef): boolean {
  if (run.trigger !== "routine" || !run.routineId) return false;
  try {
    const scope = runToolScope(run);
    return (
      scope?.length === PREP_TOOL_SCOPE.length &&
      PREP_TOOL_SCOPE.every((tool) => scope.includes(tool))
    );
  } catch (error) {
    if (error instanceof JsonColumnMismatchError) return false;
    throw error;
  }
}

/** Removes the outside text a preparation run was started with from the tasks that carried it. */
async function scrubPrepNotes(
  prisma: Pick<ExecutorDeps["prisma"], "task">,
  taskIds: readonly string[],
): Promise<void> {
  if (!taskIds.length) return;
  const tasks = await prisma.task.findMany({
    where: { id: { in: [...taskIds] } },
    select: { id: true, prompt: true },
  });
  for (const task of tasks)
    if (task.prompt.includes(PREP_NOTE_START))
      await prisma.task.updateMany({
        where: { id: task.id },
        data: { prompt: withoutPrepNote(task.prompt) },
      });
}

/**
 * A preparation run finished or failed. The outside text it was started with is not kept, and
 * the delivery check runs now instead of at its backup time. A run that ends any other way is
 * scrubbed by that check.
 */
export async function endPrepRun(
  deps: Pick<ExecutorDeps, "prisma" | "jobs">,
  run: RunRef & { taskId: string },
): Promise<void> {
  if (!isPrepRun(run) || !run.routineId) return;
  const { routineId } = run;
  await bestEffort(
    "end a preparation run",
    (async () => {
      await scrubPrepNotes(deps.prisma, [run.taskId]);
      await deps.jobs.enqueue(prepCheckJob(routineId, new Date()));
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
      endsAt: true,
      lastRunAt: true,
      timezone: true,
    },
  });
  if (!routine || !isPrepKey(routine.taskKey)) return;
  const all = await deps.prisma.run.findMany({
    where: { routineId },
    select: { id: true, taskId: true, status: true, error: true, createdAt: true },
  });
  await scrubPrepNotes(
    deps.prisma,
    all.filter((run) => !ACTIVE_STATUSES.has(run.status)).map((run) => run.taskId),
  );
  const rechecked = await deliverPrepReminder(deps, routineId, routine, all, now);
  const horizon = now.getTime() - waitExpireAfterMs() - SCRUB_GRACE_MS;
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
  const text = prepFallbackText(endsAt, routine.timezone);
  const blocks = [{ kind: "text" as const, text }];
  const clientNonce = `${prepFallbackNonce(routineId)}:${lastRunAt.getTime()}`;
  let seq: number;
  try {
    const posted = await deps.prisma.$transaction(async (tx) => {
      const existing = await tx.message.findUnique({
        where: { threadId_clientNonce: { threadId, clientNonce } },
        select: { id: true },
      });
      if (existing) return null;
      const message = await createThreadMessageInTransaction(tx, {
        threadId,
        botId: routine.botId,
        role: "bot",
        blocks,
        clientNonce,
      });
      return appendEventInTransaction(tx, {
        spaceId: routine.spaceId,
        threadId,
        botId: routine.botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: "bot", blocks },
      });
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
    if (!posted) return false;
    seq = posted.seq;
  } catch (error) {
    // A concurrent check posted it first.
    if (isUniqueViolation(error)) return false;
    throw error;
  }
  await deps.events.notify(threadId, seq);
  const bot = await deps.prisma.bot.findUnique({
    where: { id: routine.botId },
    select: { name: true },
  });
  await notifyRun(
    deps,
    {
      spaceId: routine.spaceId,
      userId: routine.userId,
      botId: routine.botId,
      threadId,
      trigger: "routine",
    },
    {
      kind: "completion",
      title: displayName(bot?.name ?? "", "Bot"),
      body: text,
      botId: routine.botId,
      threadId,
    },
    { ownerOnly: true },
  );
  return false;
}
