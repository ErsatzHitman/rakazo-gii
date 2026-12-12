// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DrawerHome } from "../../lib/navigation/drawer";

const mocks = vi.hoisted(() => ({
  pathname: "/",
  router: { push: vi.fn(), dismissTo: vi.fn() },
}));

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));
vi.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ children }: { children: ReactNode }) => <div data-testid="menu">{children}</div>,
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("expo-router", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks.router,
}));
vi.mock("react-native", () => {
  const div = ({ children, ...props }: { children?: ReactNode; style?: unknown }) => (
    <div data-style={JSON.stringify(props.style)}>{children}</div>
  );
  return {
    AccessibilityInfo: { sendAccessibilityEvent: vi.fn() },
    I18nManager: { isRTL: false },
    Platform: { OS: "android" },
    ScrollView: div,
    StyleSheet: { create: (styles: unknown) => styles },
    Text: div,
    View: div,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../lib/appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../../lib/native/native", () => ({
  useMobileTokens: () => ({}),
  useResolvedAppearance: () => "light",
  useThemedStyles: (create: () => unknown) => create(),
}));
vi.mock("../../lib/query/query", () => ({
  accountRpcQuery: () => ({}),
  queryClient: {},
  rpcQuery: () => ({}),
}));
vi.mock("../native/glass-icon-button", () => ({
  GlassIconButton: ({ testID }: { testID: string }) => <i data-testid={testID} />,
}));
vi.mock("../native/glass-surface", () => ({
  GlassSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../ui/app-mark", () => ({ AppMark: () => null }));
vi.mock("../ui/pressable-scale", () => ({
  PressableScale: ({
    children,
    testID,
    accessibilityState,
    onPress,
  }: {
    children: ReactNode;
    testID: string;
    accessibilityState?: { selected: boolean };
    onPress: () => void;
  }) => (
    <button
      type="button"
      data-testid={testID}
      data-selected={accessibilityState?.selected ?? false}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

const { DrawerContent } = await import("./drawer-content");

const home = {
  chief: { id: "bot-1", name: "Chief" },
  specialists: false,
  menu: { actions: [{ id: "a" }], onAction: vi.fn(), title: "Space", detail: [] },
} as unknown as DrawerHome;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.pathname = "/";
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

const render = (props: { persistent: boolean; width?: number; startInset?: number }) =>
  act(() =>
    root.render(
      <DrawerContent
        home={home}
        persistent={props.persistent}
        width={props.width ?? 338}
        startInset={props.startInset ?? 0}
        focusClose={false}
      />,
    ),
  );
const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

it("keeps the close button and the conversation selected in the slide-over", () => {
  mocks.pathname = "/routines";
  render({ persistent: false });

  expect(byId("drawer-close")).not.toBeNull();
  expect(byId("drawer-chat")?.getAttribute("data-selected")).toBe("true");
  expect(byId("drawer-routines")?.getAttribute("data-selected")).toBe("false");
});

it("follows the route and drops the close button beside the conversation", () => {
  mocks.pathname = "/routines";
  render({ persistent: true });

  expect(byId("drawer-close")).toBeNull();
  expect(byId("drawer-routines")?.getAttribute("data-selected")).toBe("true");
  expect(byId("drawer-chat")?.getAttribute("data-selected")).toBe("false");
});

it("returns to the conversation before opening another row beside it", () => {
  mocks.pathname = "/pages";
  render({ persistent: true });

  act(() => byId("drawer-routines")?.click());

  expect(mocks.router.dismissTo).toHaveBeenCalledWith("/");
  expect(mocks.router.push).toHaveBeenCalledOnce();
});

it("offers the switcher only after the sidebar returns to chat", () => {
  mocks.pathname = "/routine-runs";
  render({ persistent: true });

  expect(byId("menu")).toBeNull();
  act(() => byId("drawer-switch-from-chat")?.click());
  expect(mocks.router.dismissTo).toHaveBeenCalledWith("/");
  expect(home.menu.onAction).not.toHaveBeenCalled();

  mocks.pathname = "/";
  render({ persistent: true });
  expect(byId("drawer-switch-from-chat")).toBeNull();
  expect(byId("menu")).not.toBeNull();
});

it("fits the switcher below the brand and close button after the system column", () => {
  render({ persistent: false, width: 400, startInset: 84 });

  const styles = [...container.querySelectorAll("[data-style]")].map((element) =>
    element.getAttribute("data-style"),
  );
  // 400 minus the 84-point inset, two 12-point margins.
  expect(styles.some((style) => style?.endsWith(',{"width":292}]'))).toBe(true);
  expect(styles).toContain('{"paddingStart":84}');
});
