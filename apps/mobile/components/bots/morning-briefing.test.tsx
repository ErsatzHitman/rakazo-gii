// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../lib/query/query";
import { MorningBriefingGroup } from "./morning-briefing";

const { rpc, signal } = vi.hoisted(() => ({
  rpc: vi.fn(),
  signal: { listener: undefined as undefined | (() => unknown) },
}));
vi.mock("../../lib/api/api", () => ({
  rpc,
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "http://api.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../../lib/api/roster-signals", () => ({
  useSpaceChanges: (_kind: string, onChange: () => unknown) => {
    signal.listener = onChange;
  },
}));
vi.mock("../../lib/i18n/i18n", () => ({ useUiLocale: () => "en-US" }));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useFocusEffect: (effect: () => (() => void) | undefined) => {
    useEffect(effect, [effect]);
  },
}));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("react-native", () => ({
  Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) =>
    createElement("span", { role: accessibilityRole }, children),
}));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  SettingsSwitch: ({
    label,
    value,
    disabled,
    onChange,
  }: {
    label: string;
    value: boolean;
    disabled?: boolean;
    onChange: (value: boolean) => void;
  }) =>
    createElement("button", {
      type: "button",
      role: "switch",
      "aria-label": label,
      "aria-checked": value,
      disabled,
      onClick: () => onChange(!value),
    }),
}));
vi.mock("../ui/row-accessories", () => ({ RowIcon: () => null }));
vi.mock("../ui/menu-picker", () => ({
  MenuPicker: ({
    label,
    choices,
    value,
    onChange,
  }: {
    label: string;
    choices: { key: string; label: string }[];
    value: string;
    onChange: (key: string) => void;
  }) =>
    createElement(
      "div",
      { "data-picker": label, "data-value": value },
      choices.map((choice) =>
        createElement(
          "button",
          { key: choice.key, type: "button", onClick: () => onChange(choice.key) },
          choice.key,
        ),
      ),
    ),
}));

notifyManager.setScheduler((callback) => callback());

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  rpc.mockReset();
  queryClient.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const off = { available: true, enabled: false, time: null, routineId: null };
const on = { available: true, enabled: true, time: "8:00 AM", routineId: "routine-a" };

/** Answers reads from `state.current`, and a save by turning that state into `after`. */
function server(state: { current: unknown }, after: unknown = on) {
  rpc.mockImplementation(async (method: string) => {
    if (method === "morningBriefing/set") {
      state.current = after;
      return state.current;
    }
    return state.current;
  });
}

async function render() {
  await act(async () => root.render(createElement(MorningBriefingGroup, { botId: "bot-a" })));
}

const briefingSwitch = () => container.querySelector<HTMLButtonElement>('[role="switch"]');
const picker = () => container.querySelector<HTMLElement>('[data-picker="Time of day"]');
const sets = () => rpc.mock.calls.filter(([method]) => method === "morningBriefing/set");

describe("morning briefing group", () => {
  it("shows nothing for a bot that is not the owner's Chief", async () => {
    rpc.mockResolvedValue({ ...off, available: false });
    await render();
    expect(container.textContent).toBe("");
    expect(briefingSwitch()).toBeNull();
  });

  it("keeps the rows it is given in its card, alone when there is no briefing", async () => {
    const extra = createElement("p", null, "Extra row");
    const renderWith = () =>
      act(async () => root.render(createElement(MorningBriefingGroup, { botId: "bot-a" }, extra)));
    rpc.mockResolvedValue({ ...off, available: false });
    await renderWith();
    expect(container.textContent).toBe("Extra row");

    queryClient.clear();
    rpc.mockResolvedValue(off);
    await renderWith();
    expect(briefingSwitch()).not.toBeNull();
    expect(container.textContent).toContain("Extra row");
  });

  it("turns on with one tap, held until the read is back, then offers the time", async () => {
    const state = { current: off as unknown };
    const done = deferred<unknown>();
    server(state);
    await render();
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("false");
    expect(picker()).toBeNull();

    rpc.mockImplementation(async (method: string) => {
      if (method === "morningBriefing/set") return done.promise;
      return state.current;
    });
    await act(async () => briefingSwitch()!.click());
    expect(sets().map(([, input]) => input)).toEqual([
      { enabled: true, timeZone: expect.any(String) },
    ]);
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("true");
    expect(briefingSwitch()?.disabled).toBe(true);

    state.current = on;
    await act(async () => done.resolve(on));
    expect(briefingSwitch()?.disabled).toBe(false);
    expect(picker()?.getAttribute("data-value")).toBe("8:00 AM");
  });

  it("sends the chosen time with the briefing kept on", async () => {
    server({ current: on }, { ...on, time: "9:00 AM" });
    await render();
    const nine = [...picker()!.querySelectorAll("button")].find((b) => b.textContent === "9:00 AM");
    await act(async () => nine!.click());
    expect(sets().map(([, input]) => input)).toEqual([
      { enabled: true, time: "9:00 AM", timeZone: expect.any(String) },
    ]);
    expect(picker()?.getAttribute("data-value")).toBe("9:00 AM");
  });

  it("offers no time while off or on a schedule set elsewhere", async () => {
    rpc.mockResolvedValue(off);
    await render();
    expect(picker()).toBeNull();

    rpc.mockResolvedValue({ ...on, time: null });
    await act(async () => signal.listener?.());
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("true");
    expect(picker()).toBeNull();
  });

  it("says it could not save and keeps the saved value", async () => {
    rpc.mockImplementation(async (method: string) => {
      if (method === "morningBriefing/set") throw new Error("");
      return off;
    });
    await render();
    await act(async () => briefingSwitch()!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not update the morning briefing",
    );
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("false");
  });

  it("reads again on a routines signal, so a pause made elsewhere shows as off", async () => {
    rpc.mockResolvedValue(on);
    await render();
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("true");
    rpc.mockResolvedValue({ ...on, enabled: false });
    await act(async () => signal.listener?.());
    expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("false");
  });
});
