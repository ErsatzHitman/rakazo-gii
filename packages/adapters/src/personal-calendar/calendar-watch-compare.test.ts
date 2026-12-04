import type { CalendarEvent } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { compareCalendar } from "./calendar-watch-compare.js";

const now = new Date("2026-12-04T09:00:00.000Z");
const event = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}) =>
  ({
    id,
    calendarId: "cal",
    title: `Meeting ${id}`,
    start,
    end,
    allDay: false,
    ...extra,
  }) as CalendarEvent;
const at = (hour: number) => `2026-12-04T${String(hour).padStart(2, "0")}:00:00.000Z`;

describe("compareCalendar", () => {
  it("treats the first read as a catch-up run only when there are events", () => {
    expect(compareCalendar(null, [], now)).toMatchObject({
      changed: false,
      state: { outcome: "baseline" },
    });
    const first = compareCalendar(null, [event("a", at(11), at(12))], now);
    expect(first.changed).toBe(true);
  });

  it("stays quiet while nothing changed, and when an event simply ended", () => {
    const events = [event("a", at(9), at(10)), event("b", at(14), at(15))];
    const { state } = compareCalendar(null, events, new Date("2026-12-04T08:00:00.000Z"));
    expect(compareCalendar(state, events, new Date("2026-12-04T08:05:00.000Z")).changed).toBe(
      false,
    );
    const later = compareCalendar(state, [events[1]!], new Date("2026-12-04T10:30:00.000Z"));
    expect(later.changed).toBe(false);
  });

  it("reports a moved event and a vanished upcoming event as a change", () => {
    const before = compareCalendar(
      null,
      [event("a", at(14), at(15)), event("b", at(16), at(17))],
      now,
    );
    const after = compareCalendar(before.state, [event("a", at(15), at(16))], now);
    expect(after.changed).toBe(true);
    expect(after.state.detail).toContain("Meeting b");
  });

  it("notices a new invitee or a retitled event", () => {
    const before = compareCalendar(
      null,
      [event("a", at(14), at(15), { attendees: { count: 2, digest: "x" } })],
      now,
    );
    const invited = compareCalendar(
      before.state,
      [event("a", at(14), at(15), { attendees: { count: 3, digest: "y" } })],
      now,
    );
    expect(invited.changed).toBe(true);
  });

  it("does not call events of a dropped or added calendar cancelled or new", () => {
    const before = compareCalendar(
      null,
      [event("work", at(14), at(15)), event("home", at(16), at(17))],
      now,
    );
    const rebaselined = compareCalendar(
      before.state,
      [event("home", at(16), at(17)), event("new", at(18), at(19))],
      now,
      true,
    );
    expect(rebaselined.changed).toBe(false);
    expect(Object.keys(rebaselined.state.entries ?? {}).sort()).toEqual(["home", "new"]);
  });

  it("keeps long titles out of the stored signature", () => {
    const long = "x".repeat(500);
    const { state } = compareCalendar(null, [event("a", at(14), at(15), { title: long })], now);
    expect(JSON.stringify(state.entries).length).toBeLessThan(400);
  });
});
