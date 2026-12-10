// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SpacesSettings from "../../app/(settings)/spaces";
import { queryClient } from "../query/query";
import { registerSettingsSheet } from "../settings/settings-sheet";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

const state = vi.hoisted(() => ({
  events: [] as unknown[],
  spaces: [] as { id: string; name: string }[],
  overrides: [] as string[] | Error,
  header: undefined as { label: string; onPress: () => void } | null | undefined,
}));
const { element } = vi.hoisted(() => ({
  element:
    (tag: string) =>
    ({ children }: { children?: ReactNode }) =>
      createElement(tag, null, children),
}));

vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../native/native", () => ({
  native: {},
  useThemedStyles: (factory: () => unknown) => factory(),
  useMobileTokens: () => ({ foreground: "ink" }),
}));
vi.mock("../navigation/screen-header", () => ({
  useScreenHeader: ({ action }: { action?: { label: string; onPress: () => void } | null }) => {
    state.header = action;
  },
}));
vi.mock("../api/user-error", () => ({ errorText: (_: unknown, fallback = "Failed") => fallback }));
vi.mock("../api/api", () => ({
  rpc: vi.fn(async (proc: string) => {
    if (proc === "spaces/list") return { spaces: state.spaces };
    if (proc === "spaceSettings/overrides") {
      if (state.overrides instanceof Error) throw state.overrides;
      return state.overrides;
    }
    throw new Error(`Unexpected RPC: ${proc}`);
  }),
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => useEffect(effect, [effect]),
  useRouter: () => ({ push: (href: unknown) => state.events.push(href) }),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Platform: { OS: "ios" },
  ScrollView: element("div"),
  View: element("div"),
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: element("span"),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: element("div") }));
vi.mock("../../components/native/native-symbol", () => ({
  NativeSymbol: () => createElement("i", { "data-check": true }),
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({
    label,
    footer,
    children,
  }: {
    label?: string;
    footer?: string;
    children?: ReactNode;
  }) =>
    createElement(
      "section",
      null,
      label ? createElement("h2", null, label) : null,
      children,
      footer ? createElement("p", null, footer) : null,
    ),
  SettingsRow: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement("button", { type: "button", onClick: onPress }, title),
  CardRow: ({
    title,
    onPress,
    trailing,
    accessibilityState,
  }: {
    title: string;
    onPress?: () => void;
    trailing?: ReactNode;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      "button",
      { type: "button", onClick: onPress, "aria-selected": accessibilityState?.selected },
      title,
      trailing,
    ),
}));

let root: Root;
let container: HTMLDivElement;
let unregister: () => void;

async function render() {
  await act(async () => root.render(createElement(SpacesSettings)));
  await act(flush);
}
const rows = () => Array.from(container.querySelectorAll("button"), (row) => row.textContent);
async function press(title: string) {
  const row = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent === title,
  );
  await act(async () => row!.click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  state.events = [];
  state.overrides = [];
  state.header = undefined;
  unregister = registerSettingsSheet(() => state.events.push("close"));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  unregister();
  vi.unstubAllGlobals();
});

it("offers one Space's members under its name and a header plus for a new Space, leaving settings for both and remembering the return from Members", async () => {
  state.spaces = [{ id: "space-1", name: "Personal" }];
  await render();
  expect(rows()).toEqual(["Members"]);
  expect(container.querySelector("h2")?.textContent).toBe("Personal");
  expect(container.querySelector("p")).toBeNull();

  await press("Members");
  expect(state.events).toEqual([
    "close",
    { pathname: "/space-members", params: { spaceId: "space-1", fromSettings: "/spaces" } },
  ]);
  state.events = [];
  await act(async () => state.header?.onPress());
  expect(state.header?.label).toBe("New private space");
  expect(state.events).toEqual(["close", "/new-space"]);
});

it("keeps a lone Space's customized settings reachable", async () => {
  state.spaces = [{ id: "space-1", name: "Personal" }];
  state.overrides = ["voice"];
  await render();
  await vi.waitFor(() => expect(rows()).toEqual(["Members", "Settings for this Space"]));

  await press("Settings for this Space");
  expect(state.events).toEqual([
    { pathname: "/space", params: { spaceId: "space-1", name: "Personal" } },
  ]);
});

it("keeps a lone Space's settings reachable when its overrides cannot be read", async () => {
  state.spaces = [{ id: "space-1", name: "Personal" }];
  state.overrides = new Error("offline");
  await render();
  await vi.waitFor(() => expect(rows()).toEqual(["Members", "Settings for this Space"]));
});

it("lists each of several Spaces, opening its settings in place", async () => {
  state.spaces = [
    { id: "space-1", name: "Personal" },
    { id: "space-2", name: "Work" },
  ];
  await render();
  expect(rows()).toEqual(["Personal", "Work"]);
  const selected = container.querySelectorAll('[aria-selected="true"]');
  expect(Array.from(selected, (row) => row.textContent)).toEqual(["Personal"]);
  expect(container.querySelectorAll("[data-check]")).toHaveLength(1);

  await press("Work");
  expect(state.events).toEqual([
    { pathname: "/space", params: { spaceId: "space-2", name: "Work" } },
  ]);
});
