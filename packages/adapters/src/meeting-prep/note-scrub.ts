import { ACTIVE_RUN_STATUSES, waitExpireAfterMs } from "@rakazo/core";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";

/** What the scoped-run checks read of a run. */
export type RunRef = {
  id: string;
  trigger: string;
  routineId: string | null;
  specialistToolScope: unknown;
};

export const ACTIVE_STATUSES = new Set<string>(ACTIVE_RUN_STATUSES);
/** How often a run still going after a delivery check is looked at again, to clear its text. */
export const SCRUB_RECHECK_MS = 15 * 60_000;
/** Past the longest a run can sit before it is cancelled as stuck, nothing is left to wait for. */
const SCRUB_GRACE_MS = 60 * 60_000;

/** Runs that began before this are long over: a run still marked active then was expired as stuck. */
export const scrubHorizon = (now: Date) => now.getTime() - waitExpireAfterMs() - SCRUB_GRACE_MS;

/**
 * Removes the outside text a run was started with from the tasks that carried it. `start` marks
 * where the note begins and `without` gives the prompt before it.
 */
export async function scrubTaskNotes(
  prisma: Pick<ExecutorDeps["prisma"], "task">,
  taskIds: readonly string[],
  note: { start: string; without: (prompt: string) => string },
): Promise<void> {
  if (!taskIds.length) return;
  const tasks = await prisma.task.findMany({
    where: { id: { in: [...taskIds] } },
    select: { id: true, prompt: true },
  });
  for (const task of tasks)
    if (task.prompt.includes(note.start))
      await prisma.task.updateMany({
        where: { id: task.id },
        data: { prompt: note.without(task.prompt) },
      });
}
