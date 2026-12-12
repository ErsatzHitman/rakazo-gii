// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { NativeSymbol } from "./native-symbol";

vi.mock("react-native", () => ({ useWindowDimensions: () => ({ fontScale: 1 }) }));
vi.mock("expo-symbols", () => ({
  SymbolView: ({ fallback }: { fallback: ReactNode }) => fallback,
}));
const { glyph } = vi.hoisted(() => ({
  glyph: ({ importantForAccessibility }: { importantForAccessibility?: string }) =>
    createElement("i", { "data-a11y": importantForAccessibility }),
}));
vi.mock("@react-native-vector-icons/ionicons", () => ({ default: glyph }));
vi.mock("@react-native-vector-icons/material-design-icons", () => ({
  MaterialDesignIcons: glyph,
}));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({ foreground: "ink" }) }));

it("keeps the Android icon glyph out of the name a screen reader reads", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <>
        <NativeSymbol ios="gearshape" android="settings-outline" />
        <NativeSymbol ios="brain" android={{ material: "brain" }} />
      </>,
    );
  });
  const glyphs = [...container.querySelectorAll("i")].map((node) => node.dataset.a11y);
  expect(glyphs).toEqual(["no-hide-descendants", "no-hide-descendants"]);
  await act(async () => root.unmount());
});
