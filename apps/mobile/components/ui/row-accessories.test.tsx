import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const nativeState = vi.hoisted(() => ({
  platform: { OS: "android" as "android" | "ios" },
  direction: { isRTL: false },
  dimensions: { fontScale: 1 },
}));

vi.mock("react-native", () => ({
  I18nManager: nativeState.direction,
  useWindowDimensions: () => nativeState.dimensions,
}));

vi.mock("../../lib/native/native", () => ({
  native: { tertiaryLabel: "#333", label: "#111" },
  useMobileTokens: () => ({ foreground: "#111" }),
}));

vi.mock("expo-symbols", () => ({
  SymbolView: ({
    name,
    fallback,
  }: {
    name: { ios: string; android?: string };
    fallback: ReactNode;
  }) => {
    const symbol = name[nativeState.platform.OS];
    return symbol ? <span data-icon={symbol} /> : fallback;
  },
}));

vi.mock("@react-native-vector-icons/ionicons", () => ({
  default: ({ name }: { name: string }) => <span data-icon={name} />,
}));

vi.mock("@react-native-vector-icons/material-design-icons", () => ({
  MaterialDesignIcons: () => null,
}));

import { Chevron } from "./row-accessories";

describe("row disclosure chevron", () => {
  it("keeps Android disclosure glyphs within their box at large text sizes", () => {
    nativeState.platform.OS = "android";
    nativeState.direction.isRTL = false;
    nativeState.dimensions.fontScale = 1.5;
    expect(renderToStaticMarkup(<Chevron />)).toContain('data-icon="chevron-forward"');
  });

  it.each([
    ["android", false, false, "chevron_right"],
    ["android", true, false, "chevron_left"],
    ["android", false, true, "expand_more"],
    ["android", true, true, "expand_more"],
    ["ios", false, false, "chevron.right"],
    ["ios", true, false, "chevron.right"],
    ["ios", true, true, "chevron.down"],
  ] as const)(
    "uses the expected icon on %s (RTL: %s, expanded: %s)",
    (platform, rtl, expanded, icon) => {
      nativeState.platform.OS = platform;
      nativeState.dimensions.fontScale = 1;
      nativeState.direction.isRTL = rtl;

      expect(renderToStaticMarkup(<Chevron expanded={expanded} />)).toContain(
        `data-icon="${icon}"`,
      );
    },
  );
});
