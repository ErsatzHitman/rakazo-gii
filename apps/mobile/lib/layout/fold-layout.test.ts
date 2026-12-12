import { describe, expect, it } from "vitest";
import {
  bookFold,
  bookHalf,
  computerPreviewHeight,
  crossesWindow,
  tabletopLayout,
} from "./fold-layout";

describe("tabletop layout", () => {
  const hinge = { x: 0, y: 465, width: 669, height: 21 };

  it("keeps the top above a horizontal fold and the hinge below it", () => {
    expect(tabletopLayout(669, 951, [hinge])).toEqual({ top: 465, gap: 21 });
  });

  it("ignores a book-like vertical fold and a flat window", () => {
    expect(tabletopLayout(951, 669, [{ x: 465, y: 0, width: 21, height: 669 }])).toBeNull();
    expect(tabletopLayout(669, 951, [])).toBeNull();
  });

  it("ignores a fold that leaves a half too short to use", () => {
    expect(tabletopLayout(669, 951, [{ ...hinge, y: 100 }])).toBeNull();
    expect(tabletopLayout(669, 951, [{ ...hinge, y: 851 }])).toBeNull();
  });

  it("ignores a malformed or off-window frame", () => {
    expect(tabletopLayout(669, 951, [{ ...hinge, y: Number.NaN }])).toBeNull();
    expect(tabletopLayout(669, 951, [{ ...hinge, height: -21 }])).toBeNull();
    expect(tabletopLayout(669, 951, [{ ...hinge, x: 700 }])).toBeNull();
  });
});

it("accepts a zero-width division inside the window", () => {
  expect(crossesWindow({ x: 475, y: 0, width: 0, height: 669 }, 951, 669)).toBe(true);
  expect(crossesWindow({ x: 475, y: 700, width: 0, height: 669 }, 951, 669)).toBe(false);
});

describe("book fold", () => {
  it("centres the avoidance band on a zero-width fold", () => {
    expect(bookFold(951, 669, [{ x: 475.5, y: 0, width: 0, height: 669 }])).toEqual({
      start: 462,
      end: 489,
    });
    expect(bookFold(852, 883, [{ x: 426, y: 0, width: 0, height: 883 }])).toEqual({
      start: 412.5,
      end: 439.5,
    });
  });

  it("keeps a hinge wider than the band and clamps it to the window", () => {
    expect(bookFold(951, 669, [{ x: 450, y: 0, width: 60, height: 669 }])).toEqual({
      start: 450,
      end: 510,
    });
    expect(bookFold(100, 669, [{ x: 95, y: 0, width: 0, height: 669 }])).toEqual({
      start: 81.5,
      end: 100,
    });
  });

  it("ignores a horizontal fold, a malformed frame and an off-window frame", () => {
    expect(bookFold(360, 879, [{ x: 0, y: 439, width: 360, height: 0 }])).toBeNull();
    expect(bookFold(951, 669, [{ x: Number.NaN, y: 0, width: 0, height: 669 }])).toBeNull();
    expect(bookFold(951, 669, [{ x: 1000, y: 0, width: 0, height: 669 }])).toBeNull();
    expect(bookFold(951, 669, [])).toBeNull();
  });
});

describe("book half", () => {
  const band = { start: 462, end: 489 };
  const none = { left: 0, right: 0 };

  it("takes the half left larger once the side bar is out of the other", () => {
    expect(bookHalf(951, { left: 0, right: 84 }, band, false)).toEqual({ start: 0, end: 462 });
    expect(bookHalf(951, { left: 100, right: 0 }, band, false)).toEqual({ start: 489, end: 951 });
  });

  it("gives a tie to the half where reading starts", () => {
    expect(bookHalf(951, none, { start: 462, end: 489 }, false)).toEqual({ start: 0, end: 462 });
    expect(bookHalf(951, none, { start: 462, end: 489 }, true)).toEqual({ start: 489, end: 951 });
  });

  it("is null when neither half has room", () => {
    expect(bookHalf(500, none, { start: 236, end: 263 }, false)).toBeNull();
  });
});

describe("computer preview height", () => {
  it("keeps the full height on phones in portrait and on tall windows", () => {
    expect(computerPreviewHeight(874)).toBe(360);
    expect(computerPreviewHeight(667)).toBe(360);
    expect(computerPreviewHeight(1000)).toBe(360);
  });

  it("shrinks with a short window and stops at the minimum", () => {
    expect(computerPreviewHeight(466)).toBeCloseTo(279.6);
    expect(computerPreviewHeight(300)).toBe(220);
  });
});
