// @vitest-environment jsdom

import type { MessageBlock } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileArtifactTarget } from "../../../lib/artifacts/artifact-open";
import { UiSurfaceCard } from "./ui-surface-card";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../../lib/api/api", () => ({
  rpc,
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "http://api.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../../lib/i18n/i18n", () => ({ useDateLocale: () => "en-US" }));
vi.mock("../../../lib/native/native", () => ({
  native: {},
  useMobileTokens: () => ({}),
  useResolvedAppearance: () => "light",
}));
vi.mock("@rakazo/chat-ui/native", async () => {
  const { createContext } = await import("react");
  return {
    ChatChartContext: createContext(null),
    ChatMarkdown: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    useNativeLinkConfirm: () => vi.fn(),
  };
});
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  Platform: { OS: "android" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => (
    <span data-role={accessibilityRole}>{children}</span>
  ),
  TextInput: ({
    value,
    editable,
    accessibilityLabel,
    onChangeText,
  }: {
    value?: string;
    editable?: boolean;
    accessibilityLabel?: string;
    onChangeText?: (text: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      disabled={editable === false}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
}));
vi.mock("../../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../../native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onPress} disabled={disabled}>
      {label}
    </button>
  ),
}));
vi.mock("../../native/native-switch", () => ({ NativeSwitch: () => null }));
vi.mock("../../native/native-slider", () => ({ NativeSlider: () => null }));
vi.mock("../../native/native-segmented-control", () => ({ NativeSegmentedControl: () => null }));
vi.mock("../../ui/menu-picker", () => ({
  MenuPicker: ({
    label,
    choices,
    value,
  }: {
    label: string;
    choices: { key: string; label: string }[];
    value: string;
  }) => <div data-label={label}>{choices.find((choice) => choice.key === value)?.label}</div>,
}));
vi.mock("../card-option", () => ({ CardOption: () => null }));

const surface = {
  title: "Trip planner",
  root: "root",
  data: { trip: { city: "lisbon", nights: 3 }, rate: 120 },
  components: [
    { id: "root", type: "Column", children: ["city", "nights", "total", "go"] },
    {
      id: "city",
      type: "Select",
      bind: "/trip/city",
      label: "City",
      required: true,
      options: [
        { value: "lisbon", label: "Lisbon" },
        { value: "porto", label: "Porto" },
      ],
    },
    { id: "nights", type: "NumberField", bind: "/trip/nights", label: "Nights", min: 1, max: 14 },
    {
      id: "total",
      type: "Text",
      text: {
        $format: {
          value: { $mul: [{ $path: "/trip/nights" }, { $path: "/rate" }] },
          as: "currency",
          currency: "EUR",
          digits: 0,
        },
      },
    },
    { id: "go", type: "Button", label: "Book", action: "book" },
  ],
  actions: { book: { type: "submit" } },
};
const block = { kind: "ui", surface } as unknown as Extract<MessageBlock, { kind: "ui" }>;
const target: MobileArtifactTarget = { botId: "bot-1" };

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  rpc.mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = (shown = block) =>
  act(async () =>
    root.render(<UiSurfaceCard block={shown} messageId="message-1" target={target} />),
  );
const text = () => container.textContent ?? "";
const field = (label: string) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
async function type(input: HTMLInputElement, value: string) {
  // React tracks the value it last set, so a typed change goes through the native setter.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("draws the surface and recomputes a text when an input changes", async () => {
  await render();
  expect(text()).toContain("Trip planner");
  expect(text()).toContain("Lisbon");
  expect(text()).toContain("€360");
  await type(field("Nights"), "5");
  expect(text()).toContain("€600");
});

it("sends the visible values of a submit to the server", async () => {
  await render();
  await type(field("Nights"), "4");
  await act(async () => button("Book").click());
  expect(rpc).toHaveBeenCalledWith(
    "threads/uiAction",
    {
      botId: "bot-1",
      messageId: "message-1",
      submission: {
        action: "book",
        values: { "/trip/city": "lisbon", "/trip/nights": 4 },
      },
      clientNonce: expect.any(String),
    },
    expect.anything(),
  );
  expect(text()).toContain("Sent");
  expect(button("Book").disabled).toBe(true);
});

it("shows what is missing instead of sending", async () => {
  const { city: _city, ...trip } = surface.data.trip as Record<string, unknown>;
  await render({
    ...block,
    surface: { ...surface, data: { ...surface.data, trip } },
  } as typeof block);
  await act(async () => button("Book").click());
  expect(rpc).not.toHaveBeenCalled();
  expect(container.querySelector('[data-role="alert"]')?.textContent).toBe("Required");
});

it("shows a sent surface with its values and no way to send again", async () => {
  await render({
    ...block,
    submitted: {
      action: "book",
      values: { "/trip/city": "porto", "/trip/nights": 2 },
      at: "2026-01-01T00:00:00.000Z",
    },
  } as typeof block);
  expect(text()).toContain("Porto");
  expect(text()).toContain("€240");
  expect(text()).toContain("Sent");
  expect(field("Nights").disabled).toBe(true);
  expect(button("Book").disabled).toBe(true);
});

it("lets the person use the surface again once the bot changes it after a send", async () => {
  await render();
  await act(async () => button("Book").click());
  expect(button("Book").disabled).toBe(true);
  await render({
    ...block,
    surface: { ...surface, data: { ...surface.data, booked: true } },
  } as typeof block);
  expect(text()).not.toContain("Sent");
  expect(button("Book").disabled).toBe(false);
});
