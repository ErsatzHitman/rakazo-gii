import { afterEach, expect, it } from "vitest";
import { resetI18nForTests } from "./i18n";
import { formatActivityRelativeTime } from "./relative-time";

afterEach(() => resetI18nForTests());

it("formats older dates in the active language", () => {
  resetI18nForTests("de");
  const now = new Date(2026, 5, 15, 12);
  const previous = new Date(2025, 0, 15, 12);
  expect(formatActivityRelativeTime(previous.toISOString(), now)).toBe(
    previous.toLocaleDateString("de", { day: "numeric", month: "short", year: "numeric" }),
  );
});
