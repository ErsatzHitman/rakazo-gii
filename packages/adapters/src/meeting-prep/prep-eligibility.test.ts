import { describe, expect, it } from "vitest";
import type { PrepEvent } from "./prep-eligibility.js";
import { prepSkip, prepWakeTime } from "./prep-eligibility.js";

const now = new Date("2026-12-04T09:00:00.000Z");
const until = new Date(now.getTime() + 36 * 3_600_000);
const minutes = (count: number) => new Date(now.getTime() + count * 60_000).toISOString();
const meeting = (extra: Partial<PrepEvent> = {}): PrepEvent => ({
  id: "event-1",
  start: minutes(120),
  end: minutes(150),
  allDay: false,
  response: "accepted",
  others: 2,
  ...extra,
});

describe("which events get a preparation", () => {
  it("prepares a meeting with other people the owner has not declined", () => {
    expect(prepSkip(meeting(), now, until)).toBeNull();
    expect(prepSkip(meeting({ response: "organizer" }), now, until)).toBeNull();
    expect(prepSkip(meeting({ response: undefined }), now, until)).toBeNull();
  });

  it.each([
    ["an all-day event", { allDay: true }],
    ["a declined meeting", { response: "declined" as const }],
    ["a solo block", { others: 0 }],
    ["an event whose guests are unknown", { others: undefined }],
  ])("skips %s", (_name, extra) => {
    expect(prepSkip(meeting(extra), now, until)).toBe("not_a_meeting");
  });

  it("skips what has started, starts within a minute, or is past the span read", () => {
    for (const start of [minutes(-5), minutes(0.5), minutes(37 * 60)])
      expect(prepSkip(meeting({ start }), now, until)).toBe("out_of_window");
    expect(prepSkip(meeting({ start: minutes(1.5) }), now, until)).toBeNull();
  });

  it("names a bad id or start so it is counted, not dropped silently", () => {
    expect(prepSkip(meeting({ id: "" }), now, until)).toBe("bad_id");
    expect(prepSkip(meeting({ id: "x".repeat(513) }), now, until)).toBe("bad_id");
    expect(prepSkip(meeting({ start: "soon" }), now, until)).toBe("bad_start");
  });

  it("wakes 15 minutes before the start, or a moment from now when that has passed", () => {
    const start = new Date(minutes(120));
    expect(prepWakeTime(start, now).getTime()).toBe(start.getTime() - 15 * 60_000);
    expect(prepWakeTime(new Date(minutes(10)), now).getTime()).toBe(now.getTime() + 5_000);
  });
});
