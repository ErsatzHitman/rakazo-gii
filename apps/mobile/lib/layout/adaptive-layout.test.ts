import { describe, expect, it } from "vitest";
import {
  nativeSheetInsets,
  READABLE_COLUMN_WIDTH,
  readableGutter,
  readableGutters,
  SHEET_COLUMN_WIDTH,
} from "./adaptive-layout";

describe("adaptive layout", () => {
  it("centres a readable column only when the window is wider than it", () => {
    expect(readableGutter(411)).toBe(0);
    expect(readableGutter(READABLE_COLUMN_WIDTH)).toBe(0);
    expect(readableGutter(1000)).toBe((1000 - READABLE_COLUMN_WIDTH) / 2);
  });

  it("keeps clear of a cutout wider than the centring space", () => {
    expect(readableGutter(411, 24)).toBe(24);
    expect(readableGutter(1000, 24)).toBe((1000 - READABLE_COLUMN_WIDTH) / 2);
  });
});

it("preserves asymmetric safe edges and centres within the usable window", () => {
  expect(readableGutters(466, { left: 40, right: 8 })).toEqual({ left: 40, right: 8 });
  expect(readableGutters(951, { left: 40, right: 8 })).toEqual({ left: 131.5, right: 99.5 });
  expect(readableGutters(669, { left: 0, right: 44 })).toEqual({ left: 0, right: 44 });
  expect(readableGutters(402, { left: 0, right: 0 })).toEqual({ left: 0, right: 0 });
});

it("centres a phone held in landscape in the window beside its cutout", () => {
  // Phone landscape may change only deliberately.
  expect(readableGutters(915, { left: 32, right: 0 })).toEqual({ left: 113.5, right: 81.5 });
});

it("keeps a centred native sheet on the available half of a book in RTL", () => {
  expect(nativeSheetInsets(840, { left: 434, right: 0 }, true)).toEqual({ start: 0, end: 334 });
});

it("centres a sheet column of a given width", () => {
  expect(readableGutter(1000, 0, SHEET_COLUMN_WIDTH)).toBe(180);
  expect(readableGutter(600, 0, SHEET_COLUMN_WIDTH)).toBe(0);
});
