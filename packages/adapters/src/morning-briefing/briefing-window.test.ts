import { describe, expect, it } from "vitest";
import { localDay } from "./briefing-window.js";

describe("the local day of a briefing", () => {
  it.each([
    ["an ordinary day", "2026-12-05T13:00:00Z", "2026-12-05", 24],
    ["a day clocks go forward", "2026-03-08T13:00:00Z", "2026-03-08", 23],
    ["a day clocks go back", "2026-11-01T13:00:00Z", "2026-11-01", 25],
    [
      "just after local midnight, the day of the instant and not of UTC",
      "2026-12-05T05:00:30Z",
      "2026-12-05",
      24,
    ],
    ["just before local midnight", "2026-12-06T04:59:30Z", "2026-12-05", 24],
  ])("spans %s from midnight to midnight", (_name, instant, today, hours) => {
    const day = localDay(new Date(instant), "America/New_York");
    expect(day.today).toBe(today);
    expect((day.to.getTime() - day.from.getTime()) / 3_600_000).toBe(hours);
    expect(day.from.getTime()).toBeLessThanOrEqual(Date.parse(instant));
    expect(day.to.getTime()).toBeGreaterThan(Date.parse(instant));
  });
});
