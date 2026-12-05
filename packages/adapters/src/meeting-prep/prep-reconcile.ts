import { getLogger } from "@rakazo/logging";
import type { PrepRow, TaskDeps } from "../routines/chief-tasks.js";
import {
  createPrepRow,
  deletePrepRow,
  publishUpcoming,
  rearmPrepRow,
} from "../routines/chief-tasks.js";
import type { PrepEvent, PrepSkip } from "./prep-eligibility.js";
import { prepSkip } from "./prep-eligibility.js";
import type { PrepCalendar } from "./prep-source.js";
import { calendarKeyPrefix, prepKey } from "./prep-source.js";

/** What one calendar check read from each calendar it watches, and the span it read. */
export type PrepPlan = {
  calendars: Array<{ calendar: PrepCalendar; events: readonly PrepEvent[] }>;
  until: Date;
};

/** `watchId` is the calendar watch whose check this is; no row is made once it is off. */
type Who = {
  watchId: string;
  spaceId: string;
  botId: string;
  userId: string;
  threadId: string;
  timeZone: string;
};

/**
 * Brings the preparations of each read calendar in step with what it holds: one for every
 * upcoming meeting with other people, moved when the meeting moves, removed when it goes. It
 * keeps no state, so a failed tick is made good by the next, and every write is a
 * compare-and-set. A calendar that was not read is not touched, so no watch removes another's.
 * Only a calendar watch calls it, because a preparation rests on the owner's Watch for changes
 * switch for that calendar app (see `isCalendarWatched`): a briefing that merely reads the
 * calendar creates none, and one made from such a read would never be run.
 * Returns how many rows it wrote; it signals Coming up once, and only when one changed.
 */
export async function reconcilePrepTasks(
  deps: TaskDeps,
  who: Who,
  plan: PrepPlan,
  now = new Date(),
): Promise<number> {
  let written = 0;
  let full = false;
  let unwatched = false;
  const skipped = new Map<PrepSkip, number>();
  // One read for every calendar: each owns a fixed-length key prefix, so its rows are told apart
  // by that prefix. The writes below stay in order: the open-task cap is counted before each create.
  const prefixes = plan.calendars.map(({ calendar }) => calendarKeyPrefix(calendar));
  const found = prefixes.length
    ? await deps.prisma.routine.findMany({
        where: {
          userId: who.userId,
          botId: who.botId,
          OR: prefixes.map((prefix) => ({ taskKey: { startsWith: prefix } })),
        },
        select: {
          id: true,
          userId: true,
          botId: true,
          taskKey: true,
          active: true,
          nextRunAt: true,
          endsAt: true,
          lastRunAt: true,
        },
      })
    : [];
  for (const { calendar, events } of plan.calendars) {
    const prefix = calendarKeyPrefix(calendar);
    const rows = found.filter((row) => row.taskKey?.startsWith(prefix));
    const byKey = new Map(rows.map((row) => [row.taskKey, row]));
    const wanted = new Set<string>();
    const upcoming = events
      .flatMap((event) => {
        const skip = prepSkip(event, now, plan.until);
        if (skip) skipped.set(skip, (skipped.get(skip) ?? 0) + 1);
        return skip ? [] : [{ event, start: new Date(event.start) }];
      })
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    for (const { event, start } of upcoming) {
      const key = prepKey(calendar, event.id);
      wanted.add(key);
      const row = byKey.get(key);
      if (!row) {
        if (full || unwatched) continue;
        const made = await createPrepRow(
          deps,
          { ...who, source: { ...calendar, eventId: event.id }, start },
          now,
        );
        if (made === "created") written += 1;
        if (made === "unwatched") unwatched = true;
        if (made === "full") {
          full = true;
          getLogger().warn("meeting_prep.full", { "bot.id": who.botId });
        }
      } else if (row.endsAt?.getTime() !== start.getTime()) {
        // An active one is moved. A spent one (fired, so inactive with a last run) is armed
        // again; one the owner skipped has no last run and stays skipped.
        const spent = !row.active && row.lastRunAt !== null;
        if (
          (row.active || spent) &&
          (await rearmPrepRow(deps, asRow(row), start, who.timeZone, now, { spent }))
        )
          written += 1;
      }
    }
    // Rows whose meeting is still ahead and no longer wanted: cancelled, declined or made solo.
    for (const row of rows) {
      if (!row.active || !row.endsAt || wanted.has(row.taskKey ?? "")) continue;
      const startsAt = row.endsAt.getTime();
      if (startsAt <= now.getTime() || startsAt > plan.until.getTime()) continue;
      if (await deletePrepRow(deps, asRow(row))) written += 1;
    }
  }
  for (const [reason, count] of skipped) {
    if (reason === "bad_id" || reason === "bad_start")
      getLogger().warn("meeting_prep.skipped", { reason, count, "bot.id": who.botId });
  }
  if (written > 0) await publishUpcoming(deps, who.spaceId);
  return written;
}

function asRow(row: {
  id: string;
  userId: string;
  botId: string;
  taskKey: string | null;
  nextRunAt: Date | null;
  endsAt: Date | null;
}): PrepRow {
  const { id, userId, botId, taskKey, nextRunAt, endsAt } = row;
  return { id, userId, botId, taskKey: taskKey ?? "", nextRunAt, endsAt };
}
