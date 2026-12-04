import type {
  AdapterContext,
  ConnectedConnector,
  ManagedConnectorProvider,
} from "@rakazo/adapter-kit";
import type {
  CalendarEvent,
  CalendarInfo,
  CalendarResponse,
  RoutineWatch,
  StoredRoutineWatchState,
} from "@rakazo/contracts";
import { CalendarResults, StoredRoutineWatchStateSchema } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import { watchToolRefusal } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listApprovalRules, readJsonColumn } from "@rakazo/db";
import * as z from "zod";
import type { PrepPlan } from "../meeting-prep/prep-reconcile.js";
import { RoutineWatchError, RoutineWatchRetry } from "../routines/routine-watch-errors.js";
import { compareCalendar, MAX_CALENDAR_EVENTS } from "./calendar-watch-compare.js";

export const CALENDAR_WATCH_TOOL = "list_calendar_events";
export const CALENDAR_WATCH_HOURS = 36;
const MAX_WATCHED_CALENDARS = 5;
const CALENDAR_LIST_MAX_AGE_MS = 60 * 60_000;

const CalendarWatchArgs = z.object({
  windowHours: z.number().int().min(1).max(168).default(CALENDAR_WATCH_HOURS),
  connectorId: z.string().min(1),
  app: z.string().min(1),
});

/** The args of the watch the app switch makes, and so the identity that watch is matched by. */
export function calendarWatchArgs(input: { connectorId: string; app: string }) {
  return { windowHours: CALENDAR_WATCH_HOURS, connectorId: input.connectorId, app: input.app };
}

/**
 * A tool watch of the calendar read, pinned to one connected app. Only the app switch makes
 * one; a watch with this tool name and no pinned app is not read here.
 */
export function isCalendarWatch(watch: Pick<RoutineWatch, "kind" | "tool" | "args">): boolean {
  return (
    watch.kind === "tool" &&
    watch.tool === CALENDAR_WATCH_TOOL &&
    typeof watch.args?.connectorId === "string" &&
    typeof watch.args?.app === "string"
  );
}

/**
 * The stored state with the keys only the checker reads. The client parse strips them, so a
 * calendar check must read the column through this. A value that does not parse is a derived
 * cache of the last read: the check starts over with one catch-up run.
 */
export function storedCalendarState(routine: {
  id: string;
  watchState: unknown;
}): StoredRoutineWatchState | null {
  return readJsonColumn(
    StoredRoutineWatchStateSchema.nullable(),
    routine.watchState,
    { table: "routines", column: "watchState", id: routine.id },
    { fallback: null },
  );
}

/** A failed check's state: what was known before it is kept, so recovery compares against it. */
export function calendarFailureState(
  stored: StoredRoutineWatchState | null,
  now: Date,
  message: string,
): StoredRoutineWatchState {
  return {
    fingerprint: null,
    ...stored,
    checkedAt: now.toISOString(),
    outcome: "failed",
    retrying: true,
    detail: message,
    failedChecks: (stored?.failedChecks ?? 0) + 1,
  };
}

export type CalendarWatchDeps = {
  prisma: PrismaClient;
  connectors?: { managed(id: string): ManagedConnectorProvider | undefined };
};

export type Calendar = { connection: ConnectedConnector; calendarId: string };
export type Read<T> = { ok: true; data: T } | { ok: false; error: Error };

function failed(response: Exclude<CalendarResponse, { status: "ok" }>): Read<never> {
  return {
    ok: false,
    error:
      response.status === "denied"
        ? new RoutineWatchError("Calendar access was denied. Reconnect the app.")
        : new RoutineWatchRetry("Could not read the calendar."),
  };
}

export type CalendarProvider = NonNullable<ManagedConnectorProvider["calendarProvider"]>;

/** The provider's answer, or a retry for a call that threw (a timeout, a stale account, a bad body). */
async function ask(
  provider: CalendarProvider,
  connection: ConnectedConnector,
  operation: Parameters<CalendarProvider["calendar"]>[1],
  ctx: AdapterContext,
): Promise<Read<CalendarResponse>> {
  try {
    return {
      ok: true,
      data: await provider.calendar(connection, operation, ctx.operationId, ctx),
    };
  } catch {
    return { ok: false, error: new RoutineWatchRetry("Could not read the calendar.") };
  }
}

export async function listCalendars(
  provider: CalendarProvider,
  connection: ConnectedConnector,
  ctx: AdapterContext,
): Promise<Read<string[]>> {
  const asked = await ask(
    provider,
    connection,
    { action: "list_calendars", input: { source: "connected", accountId: connection.id } },
    ctx,
  );
  if (!asked.ok) return asked;
  const response = asked.data;
  if (response.status !== "ok") return failed(response);
  const parsed = CalendarResults.list_calendars.safeParse(response.data);
  if (!parsed.success)
    return { ok: false, error: new RoutineWatchRetry("Could not read the calendar.") };
  // Calendars shared with the account, holidays and birthdays are not the owner's schedule.
  const own = (a: CalendarInfo, b: CalendarInfo) =>
    Number(Boolean(b.primary)) - Number(Boolean(a.primary)) || a.name.localeCompare(b.name);
  return {
    ok: true,
    data: parsed.data.calendars
      .filter((calendar) => calendar.owned && calendar.writable)
      .sort(own)
      .slice(0, MAX_WATCHED_CALENDARS)
      .map((calendar) => calendar.calendarId),
  };
}

export async function listEvents(
  provider: CalendarProvider,
  { connection, calendarId }: Calendar,
  window: { from: string; to: string },
  ctx: AdapterContext,
): Promise<Read<CalendarEvent[]>> {
  const asked = await ask(
    provider,
    connection,
    {
      action: "list_calendar_events",
      input: { calendar: { source: "connected", accountId: connection.id, calendarId }, window },
    },
    ctx,
  );
  if (!asked.ok) return asked;
  const response = asked.data;
  if (response.status !== "ok") return failed(response);
  const parsed = CalendarResults.list_calendar_events.safeParse(response.data);
  if (!parsed.success)
    return { ok: false, error: new RoutineWatchRetry("Could not read the calendar.") };
  // A partial read would show events as gone, so a calendar that overflows pauses the watch.
  if (parsed.data.truncated)
    return {
      ok: false,
      error: new RoutineWatchError(
        "There are too many events in the watched window to check for changes.",
      ),
    };
  return { ok: true, data: parsed.data.events };
}

export type CalendarWatchOutcome = {
  changed: boolean;
  state: StoredRoutineWatchState;
  /** What each calendar read holds, for the meeting preparations to be put in step with. */
  prep: PrepPlan;
};

/**
 * One no-model read of the owner's upcoming events on a connected calendar app, compared with the
 * last read. Provider-neutral: it goes through the calendar provider of the app's connector.
 */
export async function checkCalendarWatch(
  deps: CalendarWatchDeps,
  routine: {
    id: string;
    spaceId: string;
    userId: string;
    botId: string;
    watchState: unknown;
  },
  watch: Pick<RoutineWatch, "args">,
  ctx: AdapterContext,
  now: Date,
): Promise<CalendarWatchOutcome> {
  const args = CalendarWatchArgs.safeParse(watch.args);
  if (!args.success) throw new RoutineWatchError("Turn the watch on again from the app's page.");
  const bot = await deps.prisma.bot.findUnique({
    where: { id: routine.botId },
    select: { userId: true },
  });
  if (bot?.userId !== routine.userId)
    throw new RoutineWatchError("Only the assistant's owner can watch their calendar.");
  const refusal = watchToolRefusal({
    toolName: CALENDAR_WATCH_TOOL,
    readOnly: true,
    rules: (await listApprovalRules(deps.prisma, {
      userId: routine.userId,
      spaceId: routine.spaceId,
    })) as ActionApprovalRule[],
  });
  if (refusal) throw new RoutineWatchError(refusal);
  const provider = deps.connectors?.managed(args.data.connectorId)?.calendarProvider;
  const accounts = (ctx.connectedConnections ?? []).filter(
    (connection) =>
      !connection.organizationId &&
      connection.connectorId === args.data.connectorId &&
      connection.externalId.toLowerCase() === args.data.app.toLowerCase() &&
      provider?.supportsCalendar(connection),
  );
  const connection = accounts[0];
  if (!provider || !connection || accounts.length !== 1)
    throw new RoutineWatchError(
      accounts.length > 1
        ? "More than one account of this app is connected, so which calendar to watch is unclear."
        : "The calendar app is no longer connected. Reconnect it, then turn the watch back on.",
    );

  const stored = storedCalendarState(routine);
  const window = {
    from: now.toISOString(),
    to: new Date(now.getTime() + args.data.windowHours * 3_600_000).toISOString(),
  };
  const cached = stored?.calendar;
  let listedAt = cached?.listedAt;
  let ids =
    cached && now.getTime() - Date.parse(cached.listedAt) < CALENDAR_LIST_MAX_AGE_MS
      ? cached.calendars
      : undefined;
  let refreshed = false;
  const refresh = async () => {
    const listed = await listCalendars(provider, connection, ctx);
    if (!listed.ok) throw listed.error;
    ids = listed.data;
    listedAt = now.toISOString();
    refreshed = true;
  };
  if (!ids) await refresh();
  const events = new Map<string, CalendarEvent>();
  const calendars: PrepPlan["calendars"] = [];
  const readIds: string[] = [];
  const pending = [...(ids ?? [])];
  for (let calendarId = pending.shift(); calendarId !== undefined; calendarId = pending.shift()) {
    let read = await listEvents(provider, { connection, calendarId }, window, ctx);
    // A cached id the account no longer has reads as unavailable; list again once.
    if (!read.ok && read.error instanceof RoutineWatchRetry && !refreshed) {
      await refresh();
      // Calendars the fresh list adds are read in this check, so what is stored was all read.
      const current = calendarId;
      pending.splice(
        0,
        pending.length,
        ...(ids ?? []).filter((id) => id !== current && !readIds.includes(id)),
      );
      if (!ids?.includes(calendarId)) continue;
      read = await listEvents(provider, { connection, calendarId }, window, ctx);
    }
    if (!read.ok) throw read.error;
    readIds.push(calendarId);
    calendars.push({
      calendar: { connectorId: args.data.connectorId, app: args.data.app, calendarId },
      events: read.data,
    });
    for (const event of read.data) events.set(event.id, event);
    if (events.size > MAX_CALENDAR_EVENTS)
      throw new RoutineWatchError(
        "There are too many events in the watched window to check for changes.",
      );
  }
  // What is stored is what was read, so a calendar is never recorded as watched before its events are.
  const watched = new Set(readIds);
  const calendarsChanged =
    !!cached &&
    (cached.calendars.length !== watched.size || cached.calendars.some((id) => !watched.has(id)));
  const outcome = compareCalendar(stored, [...events.values()], now, calendarsChanged);
  return {
    ...outcome,
    prep: { calendars, until: new Date(window.to) },
    state: {
      ...outcome.state,
      calendar: { listedAt: listedAt ?? now.toISOString(), calendars: readIds },
    },
  };
}
