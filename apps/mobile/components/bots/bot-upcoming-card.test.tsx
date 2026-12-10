// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../lib/query/query";
import { BotUpcomingCard } from "./bot-upcoming-card";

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
vi.mock("../../lib/i18n/i18n", () => ({ useDateLocale: () => "en-US" }));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useFocusEffect: (effect: () => (() => void) | undefined) => {
    useEffect(effect, [effect]);
  },
}));
vi.mock("../../lib/native/native", () => ({ native: {}, useMobileTokens: () => ({}) }));
vi.mock("../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("react-native", () => {
  const view = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  const Pressable = ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) =>
    createElement(
      "button",
      { type: "button", "aria-label": accessibilityLabel, disabled, onClick: onPress },
      children,
    );
  return { Pressable, StyleSheet: { hairlineWidth: 1 }, Text: view, View: view };
});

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

const prep = {
  id: "task-a",
  name: "Prepare for the Thu 10:00 AM meeting",
  runAt: "2026-12-10T09:45:00Z",
};
const call = {
  id: "task-b",
  name: "Prepare for the Fri 2:00 PM meeting",
  runAt: "2026-12-11T13:45:00Z",
};

async function render() {
  await act(async () => root.render(createElement(BotUpcomingCard, { botId: "bot-a" })));
}

const cancelButton = (name: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="Cancel ${name}"]`);

describe("coming up card", () => {
  it("shows nothing until there is a task, then lists them with one cancel each", async () => {
    rpc.mockResolvedValue([]);
    await render();
    expect(container.textContent).toBe("");

    rpc.mockResolvedValue([prep, call]);
    await act(async () => signal.listener?.());
    expect(container.textContent).toContain("Coming up");
    expect(container.textContent).toContain(prep.name);
    expect(cancelButton(prep.name)).not.toBeNull();
    expect(cancelButton(call.name)).not.toBeNull();
  });

  it("cancels one task once on a double tap and drops its row", async () => {
    const done = deferred<unknown>();
    rpc.mockImplementation((method: string) =>
      method === "upcoming/cancel" ? done.promise : Promise.resolve([prep, call]),
    );
    await render();
    await act(async () => {
      cancelButton(prep.name)!.click();
      cancelButton(prep.name)!.click();
    });
    const cancels = rpc.mock.calls.filter(([method]) => method === "upcoming/cancel");
    expect(cancels.map(([, input]) => input)).toEqual([{ botId: "bot-a", id: "task-a" }]);
    await act(async () => done.resolve({ ok: true }));
    expect(container.textContent).not.toContain(prep.name);
    expect(container.textContent).toContain(call.name);
  });

  it("says it could not cancel and keeps the row", async () => {
    rpc.mockImplementation(async (method: string) => {
      if (method === "upcoming/cancel") throw new Error("Conflict");
      return [prep];
    });
    await render();
    await act(async () => cancelButton(prep.name)!.click());
    expect(container.textContent).toContain("Could not cancel");
    expect(container.textContent).toContain(prep.name);
  });
});
