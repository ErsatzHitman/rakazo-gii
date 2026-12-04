import {
  BRIEFING_NOTE_START,
  withoutBriefingNote,
} from "../morning-briefing/morning-briefing.prompt.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { PREP_NOTE_START, withoutPrepNote } from "./meeting-prep.prompt.js";
import { scrubTaskNotes } from "./note-scrub.js";

/**
 * Removes the outside text a preparation or briefing was started with from every run of a routine
 * about to be deleted. Once the row is gone its runs lose the link to it, so neither their end nor
 * the backup check can find them again.
 */
export async function scrubRoutineRunNotes(
  prisma: Pick<ExecutorDeps["prisma"], "run" | "task">,
  routineId: string,
): Promise<void> {
  const taskIds = (
    await prisma.run.findMany({ where: { routineId }, select: { taskId: true } })
  ).map((run) => run.taskId);
  await scrubTaskNotes(prisma, taskIds, { start: PREP_NOTE_START, without: withoutPrepNote });
  await scrubTaskNotes(prisma, taskIds, {
    start: BRIEFING_NOTE_START,
    without: withoutBriefingNote,
  });
}
