import { expect, it } from "vitest";
import { usableWidth, windowClassOf } from "./window-class";

it("switches class at 600 and 840", () => {
  expect(windowClassOf(599)).toBe("compact");
  expect(windowClassOf(600)).toBe("medium");
  expect(windowClassOf(839)).toBe("medium");
  expect(windowClassOf(840)).toBe("expanded");
});

it("takes both side insets out of the width and ignores top and bottom", () => {
  const usable = (width: number, insets: Parameters<typeof usableWidth>[1]) =>
    windowClassOf(usableWidth(width, insets));
  expect(usableWidth(466, { left: 0, right: 84 })).toBe(382);
  expect(usable(466, { left: 0, right: 84 })).toBe("compact");
  expect(usableWidth(951, { left: 0, right: 84 })).toBe(867);
  expect(usable(951, { left: 0, right: 84 })).toBe("expanded");
  expect(usable(841, { left: 1, right: 1 })).toBe("medium");
});
