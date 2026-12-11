import { describe, expect, it } from "vitest";
import { drawerWidth } from "./drawer-width";
import type { FoldRegion } from "./fold-regions";
import type { Insets } from "./shell-layout";
import { shellLayout } from "./shell-layout";

const none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

function layout(
  width: number,
  height: number,
  options: {
    insets?: Partial<Insets>;
    regions?: FoldRegion[];
    rtl?: boolean;
    sidebarAllowed?: boolean;
  } = {},
) {
  return shellLayout({
    width,
    height,
    insets: { ...none, ...options.insets },
    regions: options.regions ?? [],
    rtl: options.rtl ?? false,
    sidebarAllowed: options.sidebarAllowed ?? true,
  });
}

const verticalFold = (x: number, height: number): FoldRegion => ({ x, y: 0, width: 0, height });

describe("phones keep the slide-over", () => {
  it.each([
    [411, 891, { top: 24 }],
    [375, 667, { top: 20 }],
    [402, 874, { top: 62, bottom: 34 }],
    [360, 640, {}],
    [320, 568, {}],
  ])("%ix%i portrait", (width, height, insets) => {
    const input = { ...none, ...insets };
    const result = shellLayout({
      width,
      height,
      insets: input,
      regions: [],
      rtl: false,
      sidebarAllowed: true,
    });
    expect(result.sidebar).toEqual({
      persistent: false,
      width: drawerWidth(width),
      startInset: 0,
    });
    expect(result.pane.start).toBe(0);
    expect(result.pane.width).toBe(width);
    expect(result.pane.insets).toBe(input);
    expect(result.sheet).toEqual({ left: 0, right: 0 });
  });

  it("does not split a short window", () => {
    expect(layout(915, 411, { insets: { left: 62, right: 62 } }).sidebar.persistent).toBe(false);
    expect(layout(874, 402, { insets: { left: 62, right: 62 } }).sidebar.persistent).toBe(false);
    expect(layout(1006, 412).sidebar.persistent).toBe(false);
  });

  it("measures the Duo outer display from the side that holds the status bar", () => {
    const left = layout(678, 466, { insets: { left: 84 } });
    expect(left.sidebar).toMatchObject({ persistent: false, startInset: 84 });
    const right = layout(466, 678, { insets: { right: 84 } });
    expect(right.sidebar).toMatchObject({ persistent: false, startInset: 0 });
    expect(layout(466, 678, { insets: { right: 84 }, rtl: true }).sidebar.startInset).toBe(84);
  });

  it("never splits when the sidebar is not allowed", () => {
    expect(layout(1280, 800, { sidebarAllowed: false }).sidebar.persistent).toBe(false);
  });
});

describe("flat windows", () => {
  it("splits a medium window that keeps a 400 wide pane", () => {
    const zFold = layout(690, 829);
    expect(zFold.sidebar).toMatchObject({ persistent: true, width: 260, startInset: 0 });
    expect(zFold.pane).toMatchObject({ start: 260, width: 430 });
    const duo = layout(669, 951, { insets: { top: 82, bottom: 34 } });
    expect(duo.sidebar).toMatchObject({ persistent: true, width: 260 });
    expect(duo.pane).toMatchObject({ start: 260, width: 409 });
    expect(layout(640, 800).sidebar.persistent).toBe(false);
  });

  it("splits every expanded window", () => {
    expect(layout(841, 701).sidebar.width).toBe(300);
    expect(layout(1280, 800).sidebar.width).toBe(380);
    const portraitTablet = layout(800, 1280);
    expect(portraitTablet.sidebar.width).toBe(260);
    expect(portraitTablet.pane).toMatchObject({ start: 260, width: 540 });
  });

  it("counts the status bar column in the sidebar and takes it out of the pane", () => {
    const column = layout(951, 669, { insets: { right: 84 } });
    expect(column.sidebar).toMatchObject({ persistent: true, width: 300, startInset: 0 });
    expect(column.pane.insets).toEqual({ ...none, right: 84 });

    const onTheLeft = layout(951, 669, { insets: { left: 84 } });
    expect(onTheLeft.sidebar).toMatchObject({ persistent: true, width: 384, startInset: 84 });
    expect(onTheLeft.pane).toMatchObject({ start: 384, width: 567, insets: none });
  });

  it("puts the sidebar on the right under rtl", () => {
    const result = layout(1280, 800, { rtl: true, insets: { right: 20, left: 10 } });
    expect(result.sidebar).toMatchObject({ persistent: true, width: 400, startInset: 20 });
    expect(result.pane).toMatchObject({ start: 0, width: 880 });
    expect(result.pane.insets).toEqual({ ...none, left: 10 });
  });
});

describe("book fold", () => {
  const duoInner = [verticalFold(475.5, 669)];

  it("puts the sidebar in one half and the pane in the other", () => {
    const result = layout(951, 669, { insets: { right: 84 }, regions: duoInner });
    expect(result.sidebar).toMatchObject({ persistent: true, width: 462 });
    expect(result.pane).toMatchObject({ start: 489, width: 462 });
    expect(result.pane.insets).toEqual({ ...none, right: 84 });
  });

  it("mirrors under rtl", () => {
    const result = layout(951, 669, { insets: { right: 84 }, regions: duoInner, rtl: true });
    expect(result.sidebar).toMatchObject({ persistent: true, width: 462, startInset: 84 });
    expect(result.pane).toMatchObject({ start: 0, width: 462, insets: none });
  });

  it("accepts halves just above 280", () => {
    const result = layout(690, 829, { regions: [verticalFold(345, 829)] });
    expect(result.sidebar).toMatchObject({ persistent: true, width: 331.5 });
    expect(result.pane).toMatchObject({ start: 358.5, width: 331.5 });
  });

  it("ignores a fold that leaves a half under 280 and falls back to the flat rules", () => {
    const result = layout(690, 829, { regions: [verticalFold(200, 829)] });
    expect(result.sidebar).toMatchObject({ persistent: true, width: 260 });
    expect(result.pane).toMatchObject({ start: 260, width: 430 });
  });

  it("splits a book fold in a window too short for a flat split", () => {
    expect(layout(951, 450, { regions: [verticalFold(475.5, 450)] }).sidebar.persistent).toBe(true);
  });

  it("gives a signed-out screen the larger half", () => {
    const larger = layout(951, 669, {
      insets: { right: 84 },
      regions: duoInner,
      sidebarAllowed: false,
    });
    expect(larger.sidebar.persistent).toBe(false);
    expect(larger.pane).toMatchObject({ start: 0, width: 462 });
    expect(larger.pane.insets).toEqual(none);

    const tie = layout(951, 669, { regions: duoInner, rtl: true, sidebarAllowed: false });
    expect(tie.pane).toMatchObject({ start: 489, width: 462 });
  });

  it("ignores a malformed region", () => {
    const broken = { x: Number.NaN, y: 0, width: 0, height: 669 };
    expect(layout(951, 669, { regions: [broken] })).toEqual(layout(951, 669));
  });
});

it("leaves the sidebar alone beside a tabletop fold", () => {
  const hinge = { x: 0, y: 465, width: 669, height: 21 };
  expect(layout(669, 951, { regions: [hinge] })).toEqual(layout(669, 951));
});

describe("sheet padding", () => {
  it("keeps the window's own insets on a phone", () => {
    expect(layout(411, 891, { insets: { left: 12, right: 72 } }).sheet).toEqual({
      left: 12,
      right: 72,
    });
  });

  it("centres a 640 column in a wide window", () => {
    expect(layout(1280, 800).sheet).toEqual({ left: 320, right: 320 });
  });

  it("stays inside the larger half beside a fold", () => {
    const sheet = layout(951, 669, {
      insets: { right: 84 },
      regions: [verticalFold(475.5, 669)],
    }).sheet;
    expect(sheet).toEqual({ left: 0, right: 489 });
  });
});
