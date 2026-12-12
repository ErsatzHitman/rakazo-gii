// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useWindowDimensions: vi.fn(() => ({ width: 690, height: 829 })),
}));

vi.mock("react-native", () => ({ useWindowDimensions: mocks.useWindowDimensions }));

const { PaneLayoutContext, systemSizedPresentation, useContentWidth, usePaneLayout, usePaneWidth } =
  await import("./pane-layout");

async function hookValue<T>(
  useHook: () => T,
  provide?: Parameters<typeof PaneLayoutContext.Provider>[0]["value"],
) {
  let value: T | undefined;
  function Probe() {
    value = useHook();
    return null;
  }
  const tree: ReactNode = provide
    ? createElement(PaneLayoutContext.Provider, { value: provide }, createElement(Probe))
    : createElement(Probe);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(tree));
  await act(async () => root.unmount());
  return value;
}

const pane = { width: 430, start: 260, persistent: true, sheet: { left: 0, right: 0 } };

it("has no pane and reads no window outside the shell", async () => {
  mocks.useWindowDimensions.mockClear();
  expect(await hookValue(usePaneLayout)).toBeNull();
  expect(await hookValue(useContentWidth)).toBeNull();
  expect(mocks.useWindowDimensions).not.toHaveBeenCalled();
});

it("gives the pane's width inside the shell", async () => {
  expect(await hookValue(useContentWidth, pane)).toBe(430);
  expect(await hookValue(usePaneWidth, pane)).toBe(430);
});

it("falls back to the window's width outside the shell", async () => {
  expect(await hookValue(usePaneWidth)).toBe(690);
});

it("treats only iOS system presentations as sized by the system", () => {
  expect(systemSizedPresentation("ios", "formSheet")).toBe(true);
  expect(systemSizedPresentation("ios", "modal")).toBe(true);
  expect(systemSizedPresentation("android", "formSheet")).toBe(false);
  expect(systemSizedPresentation("ios", "card")).toBe(false);
  expect(systemSizedPresentation("ios", undefined)).toBe(false);
});
