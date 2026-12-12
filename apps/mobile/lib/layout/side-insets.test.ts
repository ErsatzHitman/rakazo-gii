// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  insets: { top: 0, bottom: 0, left: 12, right: 72 },
  platform: { OS: "ios" },
  direction: { isRTL: false },
}));

vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => mocks.insets }));
vi.mock("react-native", () => ({ Platform: mocks.platform, I18nManager: mocks.direction }));

const { useSheetPadding, useSideInsets } = await import("./side-insets");
const { PaneLayoutContext } = await import("./pane-layout");

afterEach(() => {
  mocks.insets = { top: 0, bottom: 0, left: 12, right: 72 };
  mocks.platform.OS = "ios";
  mocks.direction.isRTL = false;
});

async function hookValue<T>(
  useHook: () => T,
  pane?: { width: number; sheet?: { left: number; right: number } } | null,
) {
  let value: T | undefined;
  function Probe() {
    value = useHook();
    return null;
  }
  const probe = createElement(Probe);
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      pane === undefined
        ? probe
        : createElement(
            PaneLayoutContext.Provider,
            {
              value: pane && { start: 0, persistent: false, sheet: { left: 0, right: 0 }, ...pane },
            },
            probe,
          ),
    ),
  );
  await act(async () => root.unmount());
  return value;
}

const sideInsets = () => hookValue(useSideInsets);

it("keeps content clear of a side status bar and the far cutout", async () => {
  expect(await sideInsets()).toEqual({ paddingLeft: 12, paddingRight: 72 });
});

it("keeps a page sheet clear of a side status bar", async () => {
  expect(await hookValue(useSheetPadding)).toEqual({
    paddingTop: 12,
    paddingBottom: 0,
    paddingStart: 12,
    paddingEnd: 72,
  });
});

it("pads a full-screen Android modal below the status bar and above the navigation bar", async () => {
  mocks.platform.OS = "android";
  mocks.insets = { top: 32, bottom: 24, left: 0, right: 0 };

  expect(await hookValue(useSheetPadding)).toEqual({
    paddingTop: 44,
    paddingBottom: 24,
    paddingStart: 0,
    paddingEnd: 0,
  });
});

it("centres a readable column inside a wide pane", async () => {
  mocks.insets = { top: 0, bottom: 0, left: 0, right: 0 };

  expect(await hookValue(useSideInsets, { width: 829 })).toEqual({
    paddingLeft: 54.5,
    paddingRight: 54.5,
  });
  expect(await hookValue(useSideInsets, { width: 1280 })).toEqual({
    paddingLeft: 280,
    paddingRight: 280,
  });
});

it("keeps each physical edge inset when centring the column", async () => {
  mocks.insets = { top: 0, bottom: 0, left: 0, right: 84 };

  expect(await hookValue(useSideInsets, { width: 951 })).toEqual({
    paddingLeft: 73.5,
    paddingRight: 157.5,
  });
});

it("leaves a pane no wider than the column, or no pane at all, on the raw insets", async () => {
  expect(await hookValue(useSideInsets, { width: 690 })).toEqual({
    paddingLeft: 12,
    paddingRight: 72,
  });
  expect(await hookValue(useSideInsets, null)).toEqual({ paddingLeft: 12, paddingRight: 72 });
});

it("keeps an Android modal inside the sides the pane layout gives it", async () => {
  mocks.platform.OS = "android";
  mocks.insets = { top: 32, bottom: 24, left: 0, right: 0 };

  expect(
    await hookValue(useSheetPadding, { width: 1280, sheet: { left: 320, right: 320 } }),
  ).toEqual({ paddingTop: 44, paddingBottom: 24, paddingStart: 320, paddingEnd: 320 });
  expect(
    await hookValue(useSheetPadding, { width: 829, sheet: { left: 94.5, right: 94.5 } }),
  ).toMatchObject({ paddingStart: 94.5, paddingEnd: 94.5 });
});

it("keeps an Android modal on the left half of a book in RTL", async () => {
  mocks.platform.OS = "android";
  mocks.direction.isRTL = true;
  expect(
    await hookValue(useSheetPadding, { width: 462, sheet: { left: 0, right: 489 } }),
  ).toMatchObject({ paddingStart: 489, paddingEnd: 0 });
});

it("leaves a page sheet on iOS on the raw insets in a wide pane", async () => {
  expect(
    await hookValue(useSheetPadding, { width: 1280, sheet: { left: 320, right: 320 } }),
  ).toEqual({ paddingTop: 12, paddingBottom: 0, paddingStart: 12, paddingEnd: 72 });
});
