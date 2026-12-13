// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import type { EffectCallback, ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NewTicketScreen from "../../app/new-ticket";
import { queryClient } from "../query/query";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

type HeaderAction = { label: string; disabled?: boolean; busy?: boolean; onPress: () => void };
const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  back: vi.fn(),
  header: undefined as unknown,
}));
const { rpc } = state;
vi.mock("../api/api", () => ({
  rpc: state.rpc,
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async (spaceId: string | null = "space-1") => ({
    apiBase: "http://api.test",
    sessionGeneration: 1,
    headers: spaceId ? { "x-rakazo-space-id": spaceId } : {},
  }),
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => href,
  useFocusEffect: (effect: EffectCallback) => useEffect(effect, [effect]),
  useRouter: () => ({ back: state.back }),
}));
vi.mock("../navigation/screen-header", () => ({
  useScreenHeader: ({ action }: { action: unknown }) => {
    state.header = action;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}));
vi.mock("react-native", () => ({
  ScrollView: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
}));
vi.mock("../../components/settings/form-field", () => ({
  FormField: ({
    accessibilityLabel,
    onChangeText,
    onSubmitEditing,
    value,
  }: {
    accessibilityLabel: string;
    onChangeText: (text: string) => void;
    onSubmitEditing: () => void;
    value: string;
  }) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      onKeyDown: (event: { key: string }) => {
        if (event.key === "Enter") onSubmitEditing();
      },
    }),
}));
vi.mock("../native/native", () => ({
  native: {},
  useThemedStyles: <T,>(factory: () => T) => factory(),
}));
vi.mock("../native/announce", () => ({ announceToScreenReader: vi.fn() }));
vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));

let host: HTMLDivElement;
let root: Root;
const action = () => state.header as HeaderAction;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpc.mockReset();
  state.back.mockReset();
  state.header = undefined;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  queryClient.clear();
  vi.unstubAllGlobals();
});

async function type(text: string) {
  const input = host.querySelector("input") as HTMLInputElement;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("redirects a direct new-ticket link without loading owners or showing the form when Board is off", async () => {
  rpc.mockResolvedValue({ labs: [] });
  await act(async () => root.render(createElement(NewTicketScreen)));
  await vi.waitFor(() => expect(host.textContent).toBe("/"));
  expect(rpc.mock.calls.map(([proc]) => proc)).toEqual(["me"]);
  expect(host.querySelector("input")).toBeNull();
  expect(state.header).toBeUndefined();
});

it("creates the ticket for the Space's bot and returns to the board", async () => {
  const creation = deferred<unknown>();
  rpc.mockImplementation(async (proc: string) => {
    if (proc === "me") return { labs: ["board"] };
    return proc === "bots/list" ? [{ id: "bot-1" }] : creation.promise;
  });
  await act(async () => root.render(createElement(NewTicketScreen)));
  await vi.waitFor(() => expect(action().label).toBe("Create"));
  expect(action().disabled).toBe(true);

  await type("  Write the report ");
  await vi.waitFor(() => expect(action().disabled).toBe(false));
  await act(async () => action().onPress());
  expect(rpc.mock.calls.find(([proc]) => proc === "tickets/create")?.[1]).toEqual({
    title: "Write the report",
    assigneeBotId: "bot-1",
  });
  expect(action().busy).toBe(true);
  expect(state.back).not.toHaveBeenCalled();

  await act(async () => creation.resolve({ id: "ticket-1" }));
  await vi.waitFor(() => expect(state.back).toHaveBeenCalledOnce());
});

it("shows why a ticket was not created and stays on the form", async () => {
  rpc.mockImplementation(async (proc: string) => {
    if (proc === "me") return { labs: ["board"] };
    if (proc === "bots/list") return [{ id: "bot-1" }];
    throw new Error("Offline");
  });
  await act(async () => root.render(createElement(NewTicketScreen)));
  await vi.waitFor(() => expect(action().label).toBe("Create"));
  await type("Write the report");
  await vi.waitFor(() => expect(action().disabled).toBe(false));
  await act(async () => action().onPress());
  await vi.waitFor(() => expect(host.textContent).toContain("Offline"));
  expect(state.back).not.toHaveBeenCalled();
});
