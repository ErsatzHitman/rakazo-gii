// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MeetingTranscriptScreen from "../../app/meeting-transcript";
import { queryClient } from "../query/query";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  id: "meeting-fixture",
}));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-fixture",
  captureApiRequestContext: async () => ({ apiBase: "https://app.example.test", headers: {} }),
  rpc: (method: string, input: unknown) => mocks.rpc(method, input),
}));
vi.mock("../api/roster-signals", () => ({
  useSpaceChanges: () => undefined,
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../native/native", () => ({
  native: {},
  useThemedStyles: (create: () => unknown) => create(),
}));
vi.mock("../navigation/screen-header", () => ({ useScreenHeader: () => undefined }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: mocks.id, botId: "bot-fixture" }),
  useRouter: () => ({ back: vi.fn() }),
  useFocusEffect: (effect: () => undefined | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => children,
  SettingsRow: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock("../../components/ui/row-accessories", () => ({ RowIcon: () => null }));
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  FlatList: ({
    data,
    keyExtractor,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data?: unknown[];
    keyExtractor: (item: unknown, index: number) => string;
    renderItem: (row: { item: unknown }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data?.map((item, index) => (
        <div key={keyExtractor(item, index)}>{renderItem({ item })}</div>
      ))}
      {ListFooterComponent}
    </div>
  ),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: ({
    children,
    accessibilityRole,
  }: {
    children?: ReactNode;
    accessibilityRole?: "alert";
  }) => <p role={accessibilityRole}>{children}</p>,
  View: ({
    children,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityRole?: "progressbar";
  }) =>
    createElement("div", { role: accessibilityRole, "aria-label": accessibilityLabel }, children),
}));

const fixture = {
  turns: [{ startMs: 1000, speaker: "Example speaker", text: "Example transcript text" }],
  artifactAvailable: true,
};
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  mocks.rpc.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<MeetingTranscriptScreen />));
  await act(flush);
}
const alerts = () => container.querySelectorAll('[role="alert"]');
const spinner = () => container.querySelector('[role="progressbar"]');
const retry = () =>
  [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");

it("shows a local transcript without offering to share it with the Space", async () => {
  mocks.rpc.mockResolvedValue({ ...fixture, artifactAvailable: false, localOnly: true });
  await render();
  expect(container.textContent).toContain(fixture.turns[0]?.text);
  expect(container.textContent).not.toContain("Share transcript with Space");
});

it("still offers to share an unshared legacy transcript", async () => {
  mocks.rpc.mockResolvedValue({ ...fixture, artifactAvailable: false });
  await render();
  expect(container.textContent).toContain("Share transcript with Space");
});

it("retries the same transcript after its first read fails", async () => {
  const first = deferred<typeof fixture>();
  const second = deferred<typeof fixture>();
  mocks.rpc
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  await render();
  expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  expect(spinner()?.getAttribute("aria-label")).toBe("Loading transcript…");
  expect(retry()).toBeUndefined();

  await act(async () => first.reject(new Error("Failed to fetch")));
  await act(flush);
  expect(alerts()).toHaveLength(1);
  expect(spinner()).toBeNull();
  expect(retry()).toBeDefined();

  await act(async () => retry()?.click());
  await act(flush);
  expect(mocks.rpc.mock.calls).toEqual([
    ["meetings/transcript", { id: mocks.id }],
    ["meetings/transcript", { id: mocks.id }],
  ]);
  expect(spinner()?.getAttribute("aria-label")).toBe("Loading transcript…");
  expect(alerts()).toHaveLength(0);

  await act(async () => second.resolve(fixture));
  await act(flush);
  expect(container.textContent).toContain(fixture.turns[0]?.text);
  expect(alerts()).toHaveLength(0);
  expect(spinner()).toBeNull();
  expect(retry()).toBeUndefined();
});
