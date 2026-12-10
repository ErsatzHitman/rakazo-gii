// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetI18nForTests } from "../../lib/i18n/i18n";
import { VaultKindChips } from "./vault-kind-chips";

vi.mock("../../lib/appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../../lib/native/native", () => ({
  useThemedStyles: (factory: () => unknown) => factory(),
}));
vi.mock("../ui/pressable-scale", () => ({
  PressableScale: ({
    children,
    onPress,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityState: { selected: boolean };
  }) => (
    <button type="button" data-selected={accessibilityState.selected} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  ScrollView: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel: string;
  }) => <div data-label={accessibilityLabel}>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  resetI18nForTests();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("shows every kind in full and reports the one chosen", async () => {
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <VaultKindChips
        value="card"
        onChange={onChange}
        options={[
          { value: "all", label: "All" },
          { value: "login", label: "Logins" },
          { value: "card", label: "Cards" },
        ]}
      />,
    ),
  );
  const chips = [...container.querySelectorAll("button")];
  expect(chips.map((chip) => chip.textContent)).toEqual(["All", "Logins", "Cards"]);
  expect(chips.map((chip) => chip.dataset.selected)).toEqual(["false", "false", "true"]);
  await act(async () => chips[1]!.click());
  expect(onChange).toHaveBeenCalledWith("login");
});
