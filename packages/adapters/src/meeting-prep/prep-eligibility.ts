import type { CalendarEvent } from "@rakazo/contracts";

/** The preparation runs this long before the meeting starts. */
export const PREP_LEAD_MS = 15 * 60_000;
/** A meeting this close to starting, or past, is not prepared for. */
export const PREP_MIN_LEAD_MS = 60_000;
/** A preparation made late still waits a moment from now. */
const SOONEST_WAKE_MS = 5_000;

export type PrepEvent = Pick<
  CalendarEvent,
  "id" | "start" | "end" | "allDay" | "response" | "others"
>;

/** Why an event gets no preparation; the first two are data faults worth counting. */
export type PrepSkip = "bad_id" | "bad_start" | "not_a_meeting" | "out_of_window";

/** An event that other people attend, which the owner has not declined or all-day blocked. */
export function isMeeting(event: PrepEvent): boolean {
  return !event.allDay && event.response !== "declined" && (event.others ?? 0) > 0;
}

export function prepSkip(event: PrepEvent, now: Date, until: Date): PrepSkip | null {
  if (!event.id || event.id.length > 512) return "bad_id";
  const start = Date.parse(event.start);
  if (!Number.isFinite(start)) return "bad_start";
  if (!isMeeting(event)) return "not_a_meeting";
  return start > now.getTime() + PREP_MIN_LEAD_MS && start <= until.getTime()
    ? null
    : "out_of_window";
}

/** The wake time: the lead before the start, but never sooner than a moment from now. */
export const prepWakeTime = (start: Date, now: Date) =>
  new Date(Math.max(start.getTime() - PREP_LEAD_MS, now.getTime() + SOONEST_WAKE_MS));

/**
 * Whether a briefing already given for a meeting at `oldStart` no longer serves one moved to
 * `newStart`: only when the new lead time begins after the old start, so a slip around the
 * original slot keeps the briefing and a move to another hour or day gets a new one.
 */
export const briefingOutdated = (oldStart: Date | null, newStart: Date) =>
  oldStart === null || newStart.getTime() - PREP_LEAD_MS > oldStart.getTime();
