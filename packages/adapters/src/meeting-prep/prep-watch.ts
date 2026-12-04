import type { PrismaClient } from "@rakazo/db";
import { USER_ROUTINES } from "@rakazo/db";
import { CALENDAR_WATCH_TOOL, isCalendarWatch } from "../personal-calendar/calendar-watch.js";
import { parseRoutineWatch } from "../routines/routine-watch.js";

/**
 * The owner's switch for this calendar app, when it is still on: the id of an active calendar
 * watch of the Chief for the same connector and app, else null. A preparation rests on that
 * consent, so one whose switch is gone, paused or deleted is not run.
 */
export async function calendarWatchId(
  prisma: Pick<PrismaClient, "routine">,
  input: { userId: string; botId: string; connectorId: string; app: string },
): Promise<string | null> {
  const rows = await prisma.routine.findMany({
    where: {
      ...USER_ROUTINES,
      userId: input.userId,
      botId: input.botId,
      active: true,
      watch: { path: ["tool"], equals: CALENDAR_WATCH_TOOL },
    },
    select: { id: true, watch: true },
  });
  const found = rows.find(({ watch: stored }) => {
    const watch = parseRoutineWatch(stored);
    return (
      watch !== null &&
      isCalendarWatch(watch) &&
      watch.args?.connectorId === input.connectorId &&
      String(watch.args?.app).toLowerCase() === input.app.toLowerCase()
    );
  });
  return found?.id ?? null;
}

export async function isCalendarWatched(
  prisma: Pick<PrismaClient, "routine">,
  input: { userId: string; botId: string; connectorId: string; app: string },
): Promise<boolean> {
  return (await calendarWatchId(prisma, input)) !== null;
}
