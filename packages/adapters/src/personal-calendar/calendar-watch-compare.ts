import type { CalendarEvent, StoredRoutineWatchState } from "@rakazo/contracts";
import { zonedDateTime } from "@rakazo/core";
import type { PrepUpkeep } from "../routines/chief-tasks.js";
import {
  describeEntryChanges,
  entriesFingerprint,
  ITEM_SIGNATURE,
  stableStringify,
} from "../routines/routine-watch-reading.js";

/** Events kept per check across all watched calendars; more is a partial read, not news. */
export const MAX_CALENDAR_EVENTS = 200;
const TITLE_MAX = 80;

type Span = [startMs: number, endMs: number];

function spanOf(event: CalendarEvent): Span {
  if (!event.allDay) return [Date.parse(event.start), Date.parse(event.end)];
  const startOfDay = (day: string, zone: string | undefined) =>
    (zonedDateTime(day, zone ?? "UTC") ?? new Date(`${day}T00:00:00Z`)).getTime();
  return [
    startOfDay(event.start, event.timeZone),
    startOfDay(event.end, event.endTimeZone ?? event.timeZone),
  ];
}

/**
 * One event as the tracked-item signature the watch compares: what makes a change worth a run
 * (time, title, who is invited), the span so ended events can be told from cancelled ones, and a
 * clipped title so a cancelled event can still be named. No body, place or address.
 */
function signature(event: CalendarEvent): string {
  const title = event.title.slice(0, TITLE_MAX);
  return `${ITEM_SIGNATURE}${stableStringify({
    fields: [event.start, event.end, title, event.attendees?.digest ?? null],
    span: spanOf(event),
    title,
  })}`;
}

function spanOfSignature(value: string | undefined): Span | null {
  if (!value?.startsWith(ITEM_SIGNATURE)) return null;
  try {
    const { span } = JSON.parse(value.slice(ITEM_SIGNATURE.length)) as { span?: unknown };
    return Array.isArray(span) && span.length === 2 && span.every(Number.isFinite)
      ? (span as Span)
      : null;
  } catch {
    return null;
  }
}

export function calendarEntries(events: readonly CalendarEvent[]): Record<string, string> {
  return Object.fromEntries(events.map((event) => [event.id, signature(event)]));
}

export type CalendarComparison = {
  changed: boolean;
  state: StoredRoutineWatchState;
  upkeep: PrepUpkeep;
};

/**
 * Pure: decides whether the owner's calendar changed since the last good read. Events that ended
 * since then are not cancelled ones. With no earlier read (the first after the switch, or after
 * failures that began before any good read) every upcoming event is new, so one run can decide
 * which meetings already on the calendar need preparing. When the watched calendars themselves
 * changed, only events both reads could see are compared: one that moved between calendar sets
 * is not news, and a dropped calendar's events are not cancelled.
 */
export function compareCalendar(
  previous: StoredRoutineWatchState | null,
  events: readonly CalendarEvent[],
  now: Date,
  calendarsChanged = false,
): CalendarComparison {
  const entries = calendarEntries(events);
  const fingerprint = entriesFingerprint(entries);
  const base = { checkedAt: now.toISOString(), fingerprint, entries };
  const noUpkeep: PrepUpkeep = { moved: [], gone: [] };
  if (!previous?.entries) {
    const any = events.length > 0;
    return {
      changed: any,
      state: {
        ...base,
        outcome: any ? "changed" : "baseline",
        detail: any ? describeEntryChanges({}, entries) : null,
      },
      upkeep: noUpkeep,
    };
  }
  const previousEntries = previous.entries;
  const known = Object.fromEntries(
    Object.entries(previousEntries).filter(([id, value]) => {
      if (calendarsChanged && !(id in entries)) return false;
      const span = spanOfSignature(value);
      return !span || span[1] > now.getTime();
    }),
  );
  const current = calendarsChanged
    ? Object.fromEntries(Object.entries(entries).filter(([id]) => id in previousEntries))
    : entries;
  if (entriesFingerprint(known) === entriesFingerprint(current)) {
    return {
      changed: false,
      state: { ...base, outcome: "unchanged", detail: null },
      upkeep: noUpkeep,
    };
  }
  const moved: PrepUpkeep["moved"] = [];
  for (const [id, value] of Object.entries(current)) {
    const before = spanOfSignature(known[id]);
    const after = spanOfSignature(value);
    if (before && after && before[0] !== after[0])
      moved.push({ eventId: id, start: new Date(after[0]).toISOString() });
  }
  const gone = Object.keys(known).filter((id) => !(id in current));
  return {
    changed: true,
    state: { ...base, outcome: "changed", detail: describeEntryChanges(known, current) },
    upkeep: { moved, gone },
  };
}
