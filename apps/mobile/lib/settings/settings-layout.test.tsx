// @vitest-environment jsdom

import type { ReactElement, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsLayout from "../../app/(settings)/_layout";
import { GlassBackButton, GlassCloseButton } from "../../components/native/sheet-header";

type HeaderItem = { label: string; onPress: () => void };
type BackButtonProps = { label: string; onPress: () => void };
type ScreenOptions = {
  unstable_headerLeftItems?: () => HeaderItem[];
  headerBackVisible?: boolean;
  headerLeft?: (props: { tintColor?: string }) => ReactElement<BackButtonProps>;
};

const { stack, sheet, controls } = vi.hoisted(() => ({
  stack: { route: "", routes: [] as { key: string }[], options: {} as ScreenOptions },
  controls: { ios26: true },
  sheet: { canGoBack: vi.fn(), goBack: vi.fn(), dispatch: vi.fn() },
}));

vi.mock("expo-router", () => {
  function Stack({
    screenLayout,
  }: {
    screenLayout: (args: { route: { key: string }; children: ReactNode }) => ReactNode;
  }) {
    return screenLayout({ route: { key: stack.route }, children: null });
  }
  Stack.Screen = ({ options }: { options: ScreenOptions }) => {
    stack.options = options;
    return null;
  };
  return { Stack, useNavigation: () => sheet };
});
vi.mock("expo-router/react-navigation", () => ({
  useNavigationState: (select: (state: { routes: { key: string }[] }) => boolean) =>
    select({ routes: stack.routes }),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../components/native/glass-title", () => ({
  floatingHeaderOptions: () => ({}),
  glassHeaderOptions: (title: string) => ({ title }),
}));
vi.mock("../../components/native/sheet-header", () => ({
  GlassBackButton: () => null,
  GlassCloseButton: () => null,
}));
vi.mock("../native/native-controls", () => ({ iosAtLeast: () => controls.ios26 }));
vi.mock("../native/native", () => ({ native: {}, useMobileTokens: () => ({}) }));

function headerOptions(page: string, pages: string[]) {
  stack.route = page;
  stack.routes = pages.map((key) => ({ key }));
  stack.options = {};
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<SettingsLayout />));
  act(() => root.unmount());
  return stack.options;
}

function headerItems(page: string, pages: string[]) {
  return headerOptions(page, pages).unstable_headerLeftItems?.() ?? [];
}

describe("settings sheet header", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Platform.OS = "ios";
    controls.ios26 = true;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("closes the sheet from its first page back to the screen under it", () => {
    sheet.canGoBack.mockReturnValue(true);
    const [close] = headerItems("account", ["account"]);
    expect(close?.label).toBe("Dismiss");
    close?.onPress();

    expect(sheet.goBack).toHaveBeenCalledTimes(1);
    expect(headerItems("models", ["account", "models"])).toEqual([]);
  });

  it.each(["account", "change-password"])("leaves a cold deep link to %s for Home", (page) => {
    sheet.canGoBack.mockReturnValue(false);
    const [close] = headerItems(page, [page]);
    close?.onPress();

    expect(sheet.goBack).not.toHaveBeenCalled();
    expect(sheet.dispatch).toHaveBeenCalledWith({ type: "REPLACE", payload: { name: "index" } });
  });

  it("closes the sheet with a glass close circle before iOS 26", () => {
    controls.ios26 = false;
    sheet.canGoBack.mockReturnValue(true);
    const options = headerOptions("account", ["account"]);
    const close = options.headerLeft!({});

    expect(options.unstable_headerLeftItems).toBeUndefined();
    expect(options.headerBackVisible).toBe(false);
    expect(close.type).toBe(GlassCloseButton);
    expect(close.props.label).toBe("Dismiss");
    close.props.onPress();
    expect(sheet.goBack).toHaveBeenCalledTimes(1);
  });

  it("shows an Android back circle from the inbox that dismisses through the parent", () => {
    Platform.OS = "android";
    controls.ios26 = false;
    sheet.canGoBack.mockReturnValue(true);
    const options = headerOptions("account", ["account"]);
    const back = options.headerLeft!({});

    expect(options.headerBackVisible).toBe(false);
    expect(back.type).toBe(GlassBackButton);
    expect(back.props.label).toBe("Back");
    back.props.onPress();
    expect(sheet.goBack).toHaveBeenCalledTimes(1);
    expect(sheet.dispatch).not.toHaveBeenCalled();
  });

  it.each(["account", "change-password"])(
    "shows an Android back circle for a cold link to %s that returns Home",
    (page) => {
      Platform.OS = "android";
      controls.ios26 = false;
      sheet.canGoBack.mockReturnValue(false);
      const back = headerOptions(page, [page]).headerLeft!({});
      expect(back.type).toBe(GlassBackButton);
      expect(back.props.label).toBe("Back");
      back.props.onPress();
      expect(sheet.goBack).not.toHaveBeenCalled();
      expect(sheet.dispatch).toHaveBeenCalledWith({ type: "REPLACE", payload: { name: "index" } });
    },
  );

  it("leaves a nested Android page to the stack's default back circle", () => {
    Platform.OS = "android";
    const options = headerOptions("models", ["account", "models"]);
    expect(options.headerLeft).toBeUndefined();
    expect(options.headerBackVisible).toBeUndefined();
    expect(options.unstable_headerLeftItems).toBeUndefined();
    expect(sheet.goBack).not.toHaveBeenCalled();
    expect(sheet.dispatch).not.toHaveBeenCalled();
  });
});
