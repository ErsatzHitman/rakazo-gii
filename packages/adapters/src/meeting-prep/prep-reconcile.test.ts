import { describe, expect, it, vi } from "vitest";
import type { TaskDeps } from "../routines/chief-tasks.js";
import { reconcilePrepTasks } from "./prep-reconcile.js";
import type { PrepCalendar } from "./prep-source.js";
import { prepKey } from "./prep-source.js";

describe("bringing preparations in step with several calendars", () => {
  it("reads every calendar's rows in one query and leaves each row with its own calendar", async () => {
    const now = new Date("2026-12-05T09:00:00.000Z");
    const start = new Date("2026-12-05T11:00:00.000Z");
    const [first, second] = ["cal-1", "cal-2"].map(
      (calendarId): PrepCalendar => ({ connectorId: "composio", app: "outlook", calendarId }),
    );
    const findMany = vi.fn(async () => [
      {
        id: "row-1",
        userId: "user-1",
        botId: "bot-1",
        taskKey: prepKey(second!, "event-1"),
        active: true,
        nextRunAt: new Date("2026-12-05T10:45:00.000Z"),
        endsAt: start,
        lastRunAt: null,
      },
    ]);
    const $transaction = vi.fn();
    const deps = { prisma: { routine: { findMany }, $transaction } } as unknown as TaskDeps;
    const written = await reconcilePrepTasks(
      deps,
      {
        watchId: "watch-1",
        spaceId: "space-1",
        botId: "bot-1",
        userId: "user-1",
        threadId: "thread-1",
        timeZone: "UTC",
      },
      {
        calendars: [
          { calendar: first!, events: [] },
          {
            calendar: second!,
            events: [
              {
                id: "event-1",
                start: start.toISOString(),
                end: start.toISOString(),
                allDay: false,
                others: 2,
              },
            ],
          },
        ],
        until: new Date("2026-12-06T00:00:00.000Z"),
      },
      now,
    );
    expect(written).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
    // The first calendar read empty must not remove the second calendar's row.
    expect($transaction).not.toHaveBeenCalled();
  });
});
