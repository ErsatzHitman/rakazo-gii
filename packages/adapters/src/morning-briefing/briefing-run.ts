import { prepCheckJob } from "@rakazo/adapter-kit";
import { stuckWorkStatusMessages } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import type { RunRef } from "../meeting-prep/note-scrub.js";
import {
  ACTIVE_STATUSES,
  SCRUB_RECHECK_MS,
  scrubHorizon,
  scrubTaskNotes,
} from "../meeting-prep/note-scrub.js";
import { postOwnerFallback } from "../meeting-prep/owner-fallback.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { scopeIs } from "../specialists/specialist-run-tools.js";
import { BRIEFING_NOTE_START, withoutBriefingNote } from "./morning-briefing.prompt.js";

/**
 * The tools a briefing run may use: reads of memory, notes and the scratchpad, and recording the
 * tasks its mail asks of the owner as notes marked seen. It cannot send, schedule, browse or change
 * anything else, and nobody is there to answer a question, so the outside text in its note cannot
 * make it act. It differs from the preparation scope, so the two runs tell apart by their scope.
 */
export const BRIEFING_TOOL_SCOPE: readonly string[] = [
  "recall_memory",
  "reflect_memory",
  "look_up_notes",
  "scratchpad_list",
  "record_mail_tasks",
];

/** compat-shim(after v0.16.0): the scope runs stored before briefings recorded mail tasks. */
const PREVIOUS_BRIEFING_TOOL_SCOPE: readonly string[] = [
  "recall_memory",
  "reflect_memory",
  "look_up_notes",
  "scratchpad_list",
];

/** Whether the run carries the briefing scope, the previous one included. */
export const hasBriefingScope = (run: Pick<RunRef, "id" | "specialistToolScope">): boolean =>
  scopeIs(run, BRIEFING_TOOL_SCOPE) || scopeIs(run, PREVIOUS_BRIEFING_TOOL_SCOPE);

/** The line the owner reads when a briefing run finished with nothing posted. Never event or mail text. */
export const BRIEFING_FALLBACK_TEXT = "I could not put together your morning briefing today.";

/** The firing's runs are created within this long of the claim that stamped it. */
const CLAIM_SKEW_MS = 30_000;

export const briefingFallbackNonce = (routineId: string, lastRunAt: Date) =>
  `briefing-fallback:${routineId}:${lastRunAt.getTime()}`;

/** A briefing run carries exactly the briefing tool scope, also after its routine was deleted. */
export function isBriefingRun(run: RunRef): boolean {
  return run.trigger === "routine" && hasBriefingScope(run);
}

const scrubBriefingNotes = (
  prisma: Pick<ExecutorDeps["prisma"], "task">,
  taskIds: readonly string[],
) => scrubTaskNotes(prisma, taskIds, { start: BRIEFING_NOTE_START, without: withoutBriefingNote });

/**
 * A briefing run finished or failed. The outside text it was started with is not kept, and the
 * check runs now instead of at its backup time. A run that ends any other way is scrubbed by the
 * backup check.
 */
export async function endBriefingRun(
  deps: Pick<ExecutorDeps, "prisma" | "jobs">,
  run: RunRef & { taskId: string },
): Promise<void> {
  if (!isBriefingRun(run)) return;
  const { routineId } = run;
  await bestEffort(
    "end a briefing run",
    (async () => {
      await scrubBriefingNotes(deps.prisma, [run.taskId]);
      if (routineId) await deps.jobs.enqueue(prepCheckJob(routineId, new Date()));
    })(),
  );
}

/**
 * Every run of the briefing ends with its outside text removed, however it ends, and a firing
 * whose run completed without posting anything gets one short line from the code, so the owner
 * never waits on a briefing that is not coming. While a run is still active this looks again,
 * until it ends or would long have been expired.
 */
export async function checkBriefingScrub(
  deps: ExecutorDeps,
  routineId: string,
  now = new Date(),
): Promise<void> {
  const routine = await deps.prisma.routine.findUnique({
    where: { id: routineId },
    select: { spaceId: true, userId: true, botId: true, lastRunAt: true },
  });
  if (!routine) return;
  const all = await deps.prisma.run.findMany({
    where: { routineId },
    select: { id: true, taskId: true, threadId: true, status: true, error: true, createdAt: true },
  });
  await scrubBriefingNotes(
    deps.prisma,
    all.filter((run) => !ACTIVE_STATUSES.has(run.status)).map((run) => run.taskId),
  );
  const horizon = scrubHorizon(now);
  const waiting = all.some(
    (run) => ACTIVE_STATUSES.has(run.status) && run.createdAt.getTime() > horizon,
  );
  if (waiting) {
    await deps.jobs.enqueue(prepCheckJob(routineId, new Date(now.getTime() + SCRUB_RECHECK_MS)));
    return;
  }
  if (!routine.lastRunAt) return;
  const { lastRunAt } = routine;
  // Only the latest firing counts, with its retry.
  const since = lastRunAt.getTime() - CLAIM_SKEW_MS;
  const runs = all.filter((run) => run.createdAt.getTime() >= since);
  const stuck = stuckWorkStatusMessages();
  // A run the owner stopped on purpose is not a briefing that went missing.
  if (runs.some((run) => run.status === "cancelled" && !stuck.includes(run.error ?? ""))) return;
  const completed = runs.filter((run) => run.status === "completed");
  const [finished] = completed;
  if (!finished) return;
  const delivered = await deps.prisma.message.count({
    where: {
      threadId: finished.threadId,
      role: "bot",
      runId: { in: completed.map((run) => run.id) },
    },
  });
  if (delivered > 0) return;
  await postOwnerFallback(
    deps,
    { ...routine, threadId: finished.threadId },
    { text: BRIEFING_FALLBACK_TEXT, nonce: briefingFallbackNonce(routineId, lastRunAt) },
  );
}
