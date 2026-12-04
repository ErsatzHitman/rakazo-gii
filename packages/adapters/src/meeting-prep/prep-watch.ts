import type { PrismaClient } from "@rakazo/db";
import { USER_ROUTINES } from "@rakazo/db";
import { CALENDAR_WATCH_TOOL, isCalendarWatch } from "../personal-calendar/calendar-watch.js";
import { parseRoutineWatch } from "../routines/routine-watch.js";

/**
 * Whether the owner's switch for this calendar app is still on: an active calendar watch of the
 * Chief for the same connector and app. A preparation rests on that consent, so one whose
 * switch is gone, paused or deleted is not run.
 */
export async function isCalendarWatched(
  prisma: Pick<PrismaClient, "routine">,
  input: { userId: string; botId: string; connectorId: string; app: string },
): Promise<boolean> {
  const rows = await prisma.routine.findMany({
    where: {
      ...USER_ROUTINES,
      userId: input.userId,
      botId: input.botId,
      active: true,
      watch: { path: ["tool"], equals: CALENDAR_WATCH_TOOL },
    },
    select: { watch: true },
  });
  return rows.some(({ watch: stored }) => {
    const watch = parseRoutineWatch(stored);
    return (
      watch !== null &&
      isCalendarWatch(watch) &&
      watch.args?.connectorId === input.connectorId &&
      String(watch.args?.app).toLowerCase() === input.app.toLowerCase()
    );
  });
}
