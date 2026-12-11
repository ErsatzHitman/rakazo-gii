// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallDock } from "./call-dock";

const mocks = vi.hoisted(() => ({
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  dock: {} as { style?: unknown; contentContainerStyle?: unknown },
  bar: {} as { style?: unknown } | null,
}));

vi.mock("react-native", () => ({
  ScrollView: (props: { style: unknown; contentContainerStyle: unknown; children: ReactNode }) => {
    mocks.dock = props;
    return props.children;
  },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => mocks.insets }));
vi.mock("../../lib/native/native", () => ({ native: { page: "page" } }));
vi.mock("./CallCard", () => ({ CallCard: () => null }));
vi.mock("./voice-player-bar", () => ({
  VoicePlayerBar: (props: { style: unknown }) => {
    mocks.bar = props;
    return null;
  },
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.bar = null;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function render(insets: Partial<typeof mocks.insets>, call = false) {
  mocks.insets = { top: 0, bottom: 0, left: 0, right: 0, ...insets };
  act(() => root.render(<CallDock call={call} />));
}

it("keeps phone portrait values and pads nothing", () => {
  render({ bottom: 34 });
  expect(mocks.dock.style).toEqual({
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: "50%",
    backgroundColor: "page",
  });
  expect(mocks.dock.contentContainerStyle).toEqual({ paddingLeft: 0, paddingRight: 0 });
  expect(mocks.bar?.style).toEqual({ marginTop: 8, marginBottom: 42 });
});

it("keeps clear of a system column on either side", () => {
  render({ right: 84 });
  expect(mocks.dock.contentContainerStyle).toEqual({ paddingLeft: 0, paddingRight: 84 });
  render({ left: 84 });
  expect(mocks.dock.contentContainerStyle).toEqual({ paddingLeft: 84, paddingRight: 0 });
});

it("leaves the voice bar to the call card while a call runs", () => {
  render({}, true);
  expect(mocks.bar).toBeNull();
});
