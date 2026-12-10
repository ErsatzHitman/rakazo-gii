// @vitest-environment jsdom
import type { SpecialistProfile, SpecialistProfileSummary } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  push: vi.fn(),
  params: { current: {} as Record<string, string> },
  session: { generation: 0 },
  header: { current: undefined as undefined | { title?: string; action?: unknown } },
  listeners: new Map<string, Set<() => unknown>>(),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push }),
  useLocalSearchParams: () => mocks.params.current,
  useIsFocused: () => true,
  useFocusEffect: (effect: () => (() => void) | undefined) => useEffect(effect, [effect]),
}));
vi.mock("react-native", () => {
  const node =
    (tag: string) =>
    ({ children, onPress }: Record<string, unknown>) =>
      createElement(tag, { onClick: onPress as (() => void) | undefined }, children as ReactNode);
  return {
    ActivityIndicator: () => createElement("progress"),
    ScrollView: node("div"),
    StyleSheet: { create: (styles: unknown) => styles },
    Text: node("span"),
    TextInput: ({
      accessibilityLabel,
      value,
      editable,
      onChangeText,
    }: {
      accessibilityLabel: string;
      value: string;
      editable?: boolean;
      onChangeText: (text: string) => void;
    }) =>
      createElement("input", {
        "aria-label": accessibilityLabel,
        value,
        readOnly: editable === false,
        onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({ label, children }: { label?: string; children?: ReactNode }) =>
    createElement("section", { "aria-label": label }, children),
  SettingsRow: ({
    title,
    detail,
    dimmed,
    onPress,
  }: {
    title: string;
    detail?: string;
    dimmed?: boolean;
    onPress: () => void;
  }) =>
    createElement(
      "button",
      { type: "button", "data-dimmed": String(Boolean(dimmed)), onClick: onPress },
      `${title}|${detail}`,
    ),
  SettingsInputRow: ({
    accessibilityLabel,
    value,
    editable,
    multiline,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    editable?: boolean;
    multiline?: boolean;
    onChangeText: (text: string) => void;
  }) =>
    createElement(multiline ? "textarea" : "input", {
      "aria-label": accessibilityLabel,
      value,
      readOnly: editable === false,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
}));
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement("button", { type: "button", onClick: onPress }, label),
}));
vi.mock("../../components/ui/load-failure", () => ({
  LoadFailure: ({ message }: { message: string }) => createElement("p", null, message),
}));
vi.mock("../native/native", () => ({
  native: new Proxy({}, { get: (_, key) => String(key) }),
  useThemedStyles: (create: () => unknown) => create(),
}));
vi.mock("../native/announce", () => ({ announceToScreenReader: vi.fn() }));
vi.mock("../appearance/appearance", () => ({
  mobileTokens: () => new Proxy({}, { get: (_, key) => String(key) }),
}));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../navigation/screen-header", () => ({
  useScreenHeader: (header: { title?: string; action?: unknown }) => {
    mocks.header.current = header;
  },
}));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../api/user-error", () => ({ errorText: (error: Error) => error.message }));
vi.mock("../api/roster-signals", () => ({
  useSpaceChanges: (kind: string, onChange: () => unknown, enabled: boolean) => {
    useEffect(() => {
      if (!enabled) return;
      const listeners = mocks.listeners.get(kind) ?? new Set();
      mocks.listeners.set(kind, listeners);
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    }, [kind, onChange, enabled]);
  },
}));
vi.mock("../api/api", () => ({
  rpc: mocks.rpc,
  currentApiBase: () => "https://api.example",
  selectedSpaceId: () => "space-a",
  captureApiRequestContext: async () => ({
    apiBase: "https://api.example",
    headers: { "x-rakazo-space-id": "space-a" },
    sessionGeneration: mocks.session.generation,
  }),
}));
vi.mock("../api/session", () => ({
  currentSessionGeneration: () => mocks.session.generation,
}));

const { default: ProfilesScreen } = await import("../../app/(settings)/specialist-profiles");
const { default: ProfileScreen } = await import("../../app/(settings)/specialist-profile");
const { queryClient } = await import("../query/query");

// Cache updates reach the screen inside act instead of on a later timer.
notifyManager.setScheduler((callback) => callback());

const profile = (overrides: Partial<SpecialistProfile> = {}): SpecialistProfile => ({
  id: "p1",
  name: "Vendor analyst",
  description: "Compares vendor quotes",
  instructions: "Compare price and terms.",
  version: 1,
  skills: [],
  tools: null,
  modelProvider: null,
  modelId: null,
  source: "chief",
  useCount: 0,
  lastUsedAt: null,
  retiredAt: null,
  canEdit: true,
  createdAt: "2026-01-01T10:00:00.000Z",
  updatedAt: "2026-01-01T10:00:00.000Z",
  ...overrides,
});
const summary = ({ instructions: _, ...rest }: SpecialistProfile): SpecialistProfileSummary => rest;

let container: HTMLDivElement;
let root: Root;
let stored: SpecialistProfile;

const calls = (proc: string) => mocks.rpc.mock.calls.filter(([name]) => name === proc);
const text = () => container.textContent ?? "";
const buttons = () => [...container.querySelectorAll("button")];
const field = (label: string) =>
  container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]:is(input, textarea)`,
  )!;
async function render(screen: () => ReactNode) {
  await act(async () => {
    root.render(screen());
    await flush();
  });
}
async function type(label: string, value: string) {
  await act(async () => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const headerAction = () =>
  mocks.header.current?.action as null | { label: string; disabled: boolean; onPress: () => void };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.session.generation += 1;
  mocks.params.current = { id: "p1" };
  mocks.header.current = undefined;
  stored = profile();
  mocks.rpc.mockImplementation(async (proc: string, body: Record<string, unknown>) => {
    if (proc === "specialistProfiles/list") return [summary(stored)];
    if (proc === "specialistProfiles/get") return structuredClone(stored);
    if (proc === "specialistProfiles/update") {
      stored = profile({ ...stored, ...body, version: stored.version + 1 } as SpecialistProfile);
      return structuredClone(stored);
    }
    if (proc === "specialistProfiles/retire") {
      stored = { ...stored, retiredAt: "2026-02-01T10:00:00.000Z" };
      return structuredClone(stored);
    }
    if (proc === "specialistProfiles/restore") {
      stored = { ...stored, retiredAt: null };
      return structuredClone(stored);
    }
    throw new Error(`Unexpected ${proc}`);
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  mocks.listeners.clear();
  queryClient.clear();
});

describe("specialist profiles list", () => {
  it("lists active profiles, then retired ones under their own heading, and opens one by id", async () => {
    mocks.rpc.mockImplementation(async () => [
      summary(profile()),
      summary(profile({ id: "p2", name: "Old writer", description: "Drafts", retiredAt: "x" })),
    ]);
    await render(() => createElement(ProfilesScreen));
    expect(buttons().map((row) => [row.textContent, row.dataset.dimmed])).toEqual([
      ["Vendor analyst|Compares vendor quotes", "false"],
      ["Old writer|Drafts", "true"],
    ]);
    expect(container.querySelector('section[aria-label="Retired"]')?.textContent).toContain(
      "Old writer",
    );
    await act(async () => buttons()[1]?.click());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/specialist-profile",
      params: { id: "p2" },
    });
  });

  it("reads again when the Chief changes a profile, never on a timer", async () => {
    await render(() => createElement(ProfilesScreen));
    expect(calls("specialistProfiles/list")).toHaveLength(1);
    stored = profile({ name: "Quote analyst" });
    await act(async () => {
      await Promise.all([...(mocks.listeners.get("specialists") ?? [])].map((run) => run()));
    });
    expect(text()).toContain("Quote analyst");
  });
});

describe("specialist profile editor", () => {
  it("saves only what changed, then retires and restores", async () => {
    await render(() => createElement(ProfileScreen));
    expect(headerAction()?.disabled).toBe(true);
    await type("Description", "Compares quotes.\nSummarizes differences.");
    expect(headerAction()?.disabled).toBe(false);
    await act(async () => headerAction()?.onPress());
    expect(calls("specialistProfiles/update")[0]?.[1]).toEqual({
      id: "p1",
      description: "Compares quotes.\nSummarizes differences.",
    });
    expect(headerAction()?.disabled).toBe(true);

    await act(async () =>
      buttons()
        .find((b) => b.textContent === "Retire")
        ?.click(),
    );
    expect(calls("specialistProfiles/retire")[0]?.[1]).toEqual({ id: "p1" });
    await act(async () =>
      buttons()
        .find((b) => b.textContent === "Restore")
        ?.click(),
    );
    expect(calls("specialistProfiles/restore")[0]?.[1]).toEqual({ id: "p1" });
    expect(buttons().map((b) => b.textContent)).toEqual(["Retire"]);
  });

  it("shows the refusal and keeps the draft when the name is taken", async () => {
    await render(() => createElement(ProfileScreen));
    mocks.rpc.mockImplementation(async (proc: string) => {
      if (proc === "specialistProfiles/update") throw new Error("That name is taken");
      return structuredClone(stored);
    });
    await type("Name", "Researcher");
    await act(async () => headerAction()?.onPress());
    expect(text()).toContain("That name is taken");
    expect(field("Name").value).toBe("Researcher");
  });

  it("offers no Save and no Retire to someone who cannot edit it", async () => {
    stored = profile({ canEdit: false });
    await render(() => createElement(ProfileScreen));
    expect(field("Name").readOnly).toBe(true);
    expect(headerAction()).toBeNull();
    expect(buttons()).toHaveLength(0);
  });
});
