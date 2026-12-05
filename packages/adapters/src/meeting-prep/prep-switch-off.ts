import { ACTIVE_RUN_STATUSES } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { JsonColumnMismatchError, reportJsonColumnOnce } from "@rakazo/db";
import { MAX_OPEN_TASKS } from "../routines/chief-tasks.js";
import { PREP_PREFIX, readPrepSource } from "./prep-source.js";

/**
 * Removes the Chief's active preparations that were read from one connected calendar app, in the
 * caller's transaction, when the owner turns the app's watch off. Returns the removed routine
 * ids so the caller can cancel their wake-up jobs after it commits. A row whose source cannot be
 * read is left out and reported; a spent or skipped row stays as it is.
 */
export async function deleteAppPreparations(
  tx: Prisma.TransactionClient,
  input: { userId: string; botId: string; connectorId: string; app: string },
): Promise<string[]> {
  const rows = await tx.routine.findMany({
    where: {
      userId: input.userId,
      botId: input.botId,
      taskKey: { startsWith: PREP_PREFIX },
      active: true,
    },
    select: { id: true, watchState: true },
    take: MAX_OPEN_TASKS,
  });
  const ids = rows.flatMap((row) => {
    try {
      const source = readPrepSource(row);
      return source.connectorId === input.connectorId &&
        source.app.toLowerCase() === input.app.toLowerCase()
        ? [row.id]
        : [];
    } catch (error) {
      if (!(error instanceof JsonColumnMismatchError)) throw error;
      reportJsonColumnOnce("A meeting preparation's source is unreadable", error.row);
      return [];
    }
  });
  if (!ids.length) return [];
  await tx.routine.deleteMany({
    where: {
      id: { in: ids },
      active: true,
      runs: { none: { status: { in: [...ACTIVE_RUN_STATUSES] } } },
    },
  });
  return ids;
}
