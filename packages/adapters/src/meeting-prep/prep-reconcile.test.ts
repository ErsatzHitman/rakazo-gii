import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { TaskDeps } from "../routines/chief-tasks.js";
import { reconcilePrepTasks } from "./prep-reconcile.js";

describe("bringing preparations in step with several calendars", () => {
  it("reads every calendar's rows at once, before any of them has answered", async () => {
    const answers = [deferred<never[]>(), deferred<never[]>()];
    const findMany = vi.fn(() => answers[findMany.mock.calls.length - 1]!.promise);
    const deps = { prisma: { routine: { findMany } } } as unknown as TaskDeps;
    const written = reconcilePrepTasks(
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
        calendars: ["cal-1", "cal-2"].map((calendarId) => ({
          calendar: { connectorId: "composio", app: "outlook", calendarId },
          events: [],
        })),
        until: new Date("2026-12-06T00:00:00.000Z"),
      },
      new Date("2026-12-05T09:00:00.000Z"),
    );
    await vi.waitFor(() => expect(findMany).toHaveBeenCalledTimes(2));
    for (const answer of answers) answer.resolve([]);
    await expect(written).resolves.toBe(0);
  });
});
