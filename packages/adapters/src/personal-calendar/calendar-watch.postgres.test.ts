import { randomUUID } from "node:crypto";
import type {
  ConnectedCalendarOperation,
  ConnectedConnector,
  ManagedConnectorProvider,
} from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import type { CalendarEvent } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RoutineWatchError, RoutineWatchRetry } from "../routines/routine-watch-errors.js";
import { calendarWatchArgs, checkCalendarWatch } from "./calendar-watch.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const now = new Date("2026-12-04T09:00:00.000Z");
const account: ConnectedConnector = {
  id: "account-1",
  connectorId: "composio",
  externalId: "outlook",
  displayName: "Work",
  providerRef: "ref-1",
};
const event = (id: string, hour: number): CalendarEvent => ({
  id,
  title: `Meeting ${id}`,
  calendar: { source: "connected", accountId: account.id, calendarId: "cal-a" },
  start: `2026-12-04T${hour}:00:00.000Z`,
  end: `2026-12-04T${hour + 1}:00:00.000Z`,
  allDay: false,
});

describePostgres("the calendar watch check (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string };
  const address = `calendar-watch-${randomUUID()}@rakazo.test`;
  const calls: string[] = [];
  let respond: (operation: ConnectedCalendarOperation) => unknown = () => ({
    status: "ok",
    data: {},
  });
  const provider = {
    calendarProvider: {
      supportsCalendar: () => true,
      calendar: async (_connection: unknown, operation: ConnectedCalendarOperation) => {
        calls.push(operation.action);
        return respond(operation);
      },
    },
  } as unknown as ManagedConnectorProvider;
  const deps = () => ({ prisma: system, connectors: { managed: () => provider } });
  const routine = (watchState: unknown = null) => ({ id: "routine-1", ...owner, watchState });
  const watch = { args: calendarWatchArgs({ connectorId: "composio", app: "outlook" }) };
  const context = (connections: ConnectedConnector[] = [account]) => ({
    ...createAdapterContext({ spaceId: owner.spaceId, userId: owner.userId }, owner.botId, "op"),
    connectedConnections: connections,
  });
  const calendars = (extra: unknown[] = []) => ({
    status: "ok",
    data: {
      calendars: [
        {
          source: "connected",
          accountId: account.id,
          calendarId: "cal-b",
          name: "Team",
          accountName: "Work",
          writable: true,
          owned: true,
        },
        {
          source: "connected",
          accountId: account.id,
          calendarId: "cal-a",
          name: "Mine",
          accountName: "Work",
          writable: true,
          owned: true,
          primary: true,
        },
        {
          source: "connected",
          accountId: account.id,
          calendarId: "holidays",
          name: "Holidays",
          accountName: "Work",
          writable: false,
        },
        {
          source: "connected",
          accountId: account.id,
          calendarId: "shared",
          name: "All hands",
          accountName: "Work",
          writable: true,
        },
        ...extra,
      ],
      truncated: false,
    },
  });

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provisioned = await runAsSystem("calendar watch fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    owner = { userId: provisioned.userId, spaceId: provisioned.spaceId, botId: provisioned.botId };
  });
  afterAll(async () => {
    if (owner) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: owner.spaceId } });
      await system.user.deleteMany({ where: { id: owner.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("reads only the calendars the account owns, primary first, and reuses the list until it is an hour old", async () => {
    const reads: string[] = [];
    respond = (operation) => {
      if (operation.action === "list_calendars") return calendars();
      if (operation.action === "list_calendar_events") {
        reads.push(operation.input.calendar.calendarId);
        return {
          status: "ok",
          data: { events: [event(`e-${reads.length}`, 14)], truncated: false },
        };
      }
      throw new Error("unexpected");
    };
    const first = await checkCalendarWatch(deps(), routine(), watch, context(), now);
    expect(reads).toEqual(["cal-a", "cal-b"]);
    expect(first.changed).toBe(true);
    expect(first.state.calendar?.calendars).toEqual(["cal-a", "cal-b"]);
    // What each calendar held is handed on for the meeting preparations, with the span read.
    expect(first.prep.calendars.map(({ calendar, events }) => [calendar, events.length])).toEqual([
      [{ connectorId: "composio", app: "outlook", calendarId: "cal-a" }, 1],
      [{ connectorId: "composio", app: "outlook", calendarId: "cal-b" }, 1],
    ]);
    expect(first.prep.until.getTime()).toBe(now.getTime() + 36 * 3_600_000);

    calls.length = 0;
    const soon = new Date(now.getTime() + 5 * 60_000);
    await checkCalendarWatch(deps(), routine(first.state), watch, context(), soon);
    expect(calls).not.toContain("list_calendars");
    calls.length = 0;
    const later = new Date(now.getTime() + 61 * 60_000);
    await checkCalendarWatch(deps(), routine(first.state), watch, context(), later);
    expect(calls).toContain("list_calendars");
  });

  it("lists the calendars again once when a cached one stops answering", async () => {
    const stored = {
      checkedAt: now.toISOString(),
      outcome: "unchanged" as const,
      fingerprint: null,
      detail: null,
      entries: {},
      calendar: { listedAt: now.toISOString(), calendars: ["gone"] },
    };
    let listed = 0;
    const reads: string[] = [];
    respond = (operation) => {
      if (operation.action === "list_calendars") {
        listed += 1;
        return calendars();
      }
      if (operation.action === "list_calendar_events") {
        const calendarId = operation.input.calendar.calendarId;
        reads.push(calendarId);
        return calendarId === "gone"
          ? { status: "unavailable" }
          : { status: "ok", data: { events: [], truncated: false } };
      }
      throw new Error("unexpected");
    };
    const outcome = await checkCalendarWatch(deps(), routine(stored), watch, context(), now);
    expect(listed).toBe(1);
    expect(reads).toEqual(["gone", "cal-a", "cal-b"]);
    expect(outcome.state.calendar?.calendars).toEqual(["cal-a", "cal-b"]);
  });

  it("retries a provider outage, pauses on a denied account or a truncated read, and needs exactly one account", async () => {
    respond = () => ({ status: "unavailable" });
    await expect(
      checkCalendarWatch(deps(), routine(), watch, context(), now),
    ).rejects.toBeInstanceOf(RoutineWatchRetry);
    respond = () => {
      throw new Error("The operation was aborted due to timeout.");
    };
    await expect(
      checkCalendarWatch(deps(), routine(), watch, context(), now),
    ).rejects.toBeInstanceOf(RoutineWatchRetry);
    respond = () => ({ status: "denied" });
    await expect(
      checkCalendarWatch(deps(), routine(), watch, context(), now),
    ).rejects.toBeInstanceOf(RoutineWatchError);
    respond = (operation) =>
      operation.action === "list_calendars"
        ? calendars()
        : { status: "ok", data: { events: [], truncated: true } };
    await expect(checkCalendarWatch(deps(), routine(), watch, context(), now)).rejects.toThrow(
      "too many events",
    );
    await expect(checkCalendarWatch(deps(), routine(), watch, context([]), now)).rejects.toThrow(
      "no longer connected",
    );
    await expect(
      checkCalendarWatch(
        deps(),
        routine(),
        watch,
        context([account, { ...account, id: "account-2" }]),
        now,
      ),
    ).rejects.toThrow("More than one account");
  });

  it("refuses a routine that does not run as the assistant's owner", async () => {
    await expect(
      checkCalendarWatch(deps(), { ...routine(), userId: "someone-else" }, watch, context(), now),
    ).rejects.toThrow("Only the assistant's owner");
  });

  it("starts over with a catch-up read when the stored state is not in the current shape", async () => {
    respond = (operation) =>
      operation.action === "list_calendars"
        ? calendars()
        : { status: "ok", data: { events: [event("x", 15)], truncated: false } };
    const outcome = await checkCalendarWatch(
      deps(),
      routine({ entries: 7 }),
      watch,
      context(),
      now,
    );
    expect(outcome.changed).toBe(true);
  });
});
