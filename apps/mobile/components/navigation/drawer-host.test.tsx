// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, createElement, useContext, useEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DrawerHome } from "../../lib/navigation/drawer";
import {
  clearDrawerHome,
  closeDrawer,
  engageDrawer,
  openDrawer,
  publishDrawerHome,
} from "../../lib/navigation/drawer";

const phoneInsets = { top: 24, right: 0, bottom: 0, left: 0 };
const mocks = vi.hoisted(() => ({
  window: { width: 411, height: 891 },
  layout: undefined as
    | ((event: { nativeEvent: { layout: { width: number; height: number } } }) => void)
    | undefined,
  insets: { top: 24, right: 0, bottom: 0, left: 0 },
  regions: [] as { x: number; y: number; width: number; height: number }[],
  i18n: { isRTL: false },
  reduced: false,
  drawerContent: [] as { startInset: number; persistent: boolean; width: number }[],
  pan: {
    enabled: undefined as boolean | undefined,
    touchesDown: undefined as
      | ((event: { changedTouches: { x: number }[] }, manager: { fail: () => void }) => void)
      | undefined,
  },
}));

vi.mock("react-native", async () => {
  const { createElement: h } = await import("react");
  type Style = Record<string, unknown> | Style[] | undefined;
  const flatten = (style: Style): Record<string, unknown> =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : (style ?? {});
  const view = ({
    children,
    style,
    pointerEvents,
    onLayout,
  }: {
    children?: unknown;
    style?: Style;
    pointerEvents?: string;
    onLayout?: typeof mocks.layout;
  }) => {
    if (onLayout) mocks.layout = onLayout;
    return h(
      "div",
      { "data-style": JSON.stringify(flatten(style)), "data-pointer-events": pointerEvents },
      children as never,
    );
  };
  return {
    View: view,
    Pressable: view,
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten,
      absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: () => {} },
    I18nManager: mocks.i18n,
    useWindowDimensions: () => mocks.window,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const { useRef } = await import("react");
  return {
    default: { View },
    ReduceMotion: { Never: "never" },
    cancelAnimation: () => {},
    useAnimatedReaction: () => {},
    useAnimatedStyle: (style: () => unknown) => style(),
    useReducedMotion: () => mocks.reduced,
    useSharedValue: (initial: number) => {
      const box = useRef({
        value: initial,
        get() {
          return box.current.value;
        },
        set(next: number) {
          box.current.value = next;
        },
      });
      return box.current;
    },
    withSpring: (to: number) => to,
    withTiming: (to: number) => to,
  };
});
vi.mock("react-native-worklets", () => ({
  scheduleOnUI: (work: () => void) => work(),
  scheduleOnRN: (work: (...args: unknown[]) => void, ...args: unknown[]) => work(...args),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: unknown }) => children,
  Gesture: {
    Pan: () => {
      const chain: unknown = new Proxy(
        {},
        {
          get:
            (_, name) =>
            (...args: never[]) => {
              if (name === "enabled") mocks.pan.enabled = args[0];
              if (name === "onTouchesDown") mocks.pan.touchesDown = args[0];
              return chain;
            },
        },
      );
      return chain;
    },
  },
}));
vi.mock("../../lib/appearance/motion", () => ({
  motion: { duration: { quick: 160 }, spring: { gentle: {} } },
}));
vi.mock("../../lib/native/native", () => ({
  useMobileTokens: () => ({ overlay: "#000", background: "#fff" }),
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext } = await import("react");
  return {
    SafeAreaInsetsContext: createContext(null),
    useSafeAreaInsets: () => mocks.insets,
  };
});
vi.mock("../../lib/layout/fold-regions", () => ({ useFoldRegions: () => mocks.regions }));
vi.mock("./drawer-content", () => ({
  DrawerContent: (props: { startInset: number; persistent: boolean; width: number }) => {
    mocks.drawerContent.push(props);
    return null;
  },
}));

const { DrawerHost } = await import("./drawer-host");
const { drawerWidth } = await import("./drawer-motion");
const { PaneLayoutContext } = await import("../../lib/layout/pane-layout");
const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");

const owner = Symbol("home");
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.window.width = 411;
  mocks.window.height = 891;
  mocks.layout = undefined;
  mocks.insets = { ...phoneInsets };
  mocks.regions = [];
  mocks.i18n.isRTL = false;
  mocks.reduced = false;
  mocks.drawerContent.length = 0;
  container = document.createElement("div");
  root = createRoot(container);
  act(() => publishDrawerHome(owner, { chief: null } as DrawerHome));
});
afterEach(() => {
  act(() => root.unmount());
  act(() => {
    closeDrawer();
    clearDrawerHome(owner);
  });
});

const render = (active: boolean, children: ReactNode = null) =>
  act(() => root.render(<DrawerHost active={active}>{children}</DrawerHost>));
const host = () => container.firstElementChild as HTMLElement;
const style = (element: Element) => JSON.parse(element.getAttribute("data-style") ?? "{}");

it("starts with only the conversation and swipes in from the edge on the home route", () => {
  render(true);

  expect(mocks.pan.enabled).toBe(true);
  expect(host().children).toHaveLength(1);
  expect(style(host().children[0] as Element)).toEqual({ flex: 1 });
});

it("builds the overlay when the drawer opens, as wide as the drawer on the window", () => {
  render(true);
  act(() => openDrawer());

  const overlay = host().children[1] as Element;
  expect(overlay.getAttribute("data-pointer-events")).toBe("auto");
  expect(style(overlay.children[1] as Element).width).toBe(drawerWidth(411));
  expect(style(host().children[0] as Element)).toEqual({ flex: 1 });
});

it("disables the swipe and shows no drawer away from the home route", () => {
  render(false);
  act(() => openDrawer());

  expect(mocks.pan.enabled).toBe(false);
  expect(host().children).toHaveLength(1);
});

it("lets only a touch within the edge zone start the swipe", () => {
  render(true);
  const fail = vi.fn();

  mocks.pan.touchesDown?.({ changedTouches: [{ x: 20 }] }, { fail });
  expect(fail).not.toHaveBeenCalled();

  mocks.pan.touchesDown?.({ changedTouches: [{ x: 40 }] }, { fail });
  expect(fail).toHaveBeenCalledOnce();
});

const duoInnerRegion = { x: 475.5, y: 0, width: 0, height: 669 };
const sidebar = () => host().children[1] as Element;
const panelOf = (element: Element) => element.children[1] as Element;

function Probe({ onMount, onCleanup }: { onMount: () => void; onCleanup: () => void }) {
  const [taps, setTaps] = useState(0);
  useEffect(() => {
    onMount();
    return onCleanup;
  }, [onMount, onCleanup]);
  return (
    <button type="button" id="probe" onClick={() => setTaps(taps + 1)}>
      {taps}
    </button>
  );
}

function Readout() {
  const pane = useContext(PaneLayoutContext);
  const insets = useContext(SafeAreaInsetsContext);
  return <output>{JSON.stringify({ width: pane?.width, insets })}</output>;
}

it("keeps the same conversation mounted while the window crosses the sidebar breakpoint", () => {
  const onMount = vi.fn();
  const onCleanup = vi.fn();
  const probe = createElement(Probe, { onMount, onCleanup });
  render(true, probe);
  const button = container.querySelector("#probe") as HTMLButtonElement;
  act(() => button.click());

  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true, probe);
  expect(container.querySelector("#probe")).toBe(button);
  expect(host().firstElementChild?.contains(button)).toBe(true);

  mocks.window.width = 411;
  mocks.window.height = 891;
  render(true, probe);
  expect(container.querySelector("#probe")).toBe(button);
  expect(button.textContent).toBe("1");
  expect(onMount).toHaveBeenCalledOnce();
  expect(onCleanup).not.toHaveBeenCalled();
});

it("shows a sidebar beside the conversation on a wide window, on every route", () => {
  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);
  render(true);

  expect(mocks.pan.enabled).toBe(false);
  expect(style(host().children[0] as Element)).toEqual({ flex: 1, marginStart: 300, marginEnd: 0 });
  expect(style(sidebar()).width).toBe(300);
  expect(style(sidebar().children[0] as Element).display).toBe("none");
  expect(style(panelOf(sidebar())).transform).toEqual([{ translateX: 0 }]);

  render(false);
  expect(style(sidebar()).width).toBe(300);
  expect(style(host().children[0] as Element).marginStart).toBe(300);
});

it("follows the shell's own size when the reported window lags a rotation", () => {
  render(true);
  act(() => mocks.layout?.({ nativeEvent: { layout: { width: 900, height: 700 } } }));
  render(true);

  expect(style(sidebar()).width).toBe(300);
  expect(style(host().children[0] as Element)).toEqual({ flex: 1, marginStart: 300, marginEnd: 0 });
});

it("shows the sidebar fully with reduced motion", () => {
  mocks.reduced = true;
  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);
  render(true);

  expect(style(panelOf(sidebar())).opacity).toBe(1);
});

it("hides the sidebar again when the window narrows", () => {
  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);
  mocks.window.width = 411;
  mocks.window.height = 891;
  render(true);
  render(true);

  expect(host().children).toHaveLength(1);
  expect(mocks.pan.enabled).toBe(true);
});

it("closes an open drawer when the window widens into a sidebar", () => {
  render(true);
  act(() => openDrawer());

  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);
  mocks.window.width = 411;
  mocks.window.height = 891;
  render(true);

  expect(sidebar().getAttribute("data-pointer-events")).toBe("none");
});

it("keeps the conversation clear of the fold with the sidebar in one half", () => {
  mocks.window.width = 951;
  mocks.window.height = 669;
  mocks.insets = { top: 0, right: 84, bottom: 0, left: 0 };
  mocks.regions = [duoInnerRegion];
  render(true, <Readout />);

  expect(style(host().children[0] as Element)).toMatchObject({ marginStart: 489, marginEnd: 0 });
  expect(style(sidebar()).width).toBe(462);
  expect(JSON.parse(container.querySelector("output")?.textContent ?? "{}")).toEqual({
    width: 462,
    insets: { top: 0, right: 84, bottom: 0, left: 0 },
  });
});

it("gives the conversation its own width and insets inside the sidebar layout", () => {
  mocks.window.width = 900;
  mocks.window.height = 700;
  mocks.insets = { top: 24, right: 0, bottom: 0, left: 40 };
  render(true, <Readout />);

  expect(JSON.parse(container.querySelector("output")?.textContent ?? "{}")).toEqual({
    width: 560,
    insets: { top: 24, right: 0, bottom: 0, left: 0 },
  });
});

it("leaves the conversation the phone's own width and insets", () => {
  render(true, <Readout />);

  expect(JSON.parse(container.querySelector("output")?.textContent ?? "{}")).toEqual({
    width: 411,
    insets: phoneInsets,
  });
});

it("keeps the sidebar on the side the menu starts from under right-to-left", () => {
  mocks.i18n.isRTL = true;
  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);

  expect(style(host().children[0] as Element)).toMatchObject({ marginStart: 300, marginEnd: 0 });
});

it("clears a status column on the side the drawer slides in from", () => {
  mocks.window.width = 678;
  mocks.window.height = 466;
  mocks.insets = { top: 0, right: 0, bottom: 0, left: 84 };
  render(true);
  act(() => engageDrawer());

  expect(mocks.drawerContent.at(-1)?.startInset).toBe(84);
  const fail = vi.fn();
  mocks.pan.touchesDown?.({ changedTouches: [{ x: 40 }] }, { fail });
  expect(fail).toHaveBeenCalledOnce();
  mocks.pan.touchesDown?.({ changedTouches: [{ x: 100 }] }, { fail });
  expect(fail).toHaveBeenCalledOnce();
  mocks.pan.touchesDown?.({ changedTouches: [{ x: 120 }] }, { fail });
  expect(fail).toHaveBeenCalledTimes(2);
});

it("measures the edge from the right under right-to-left", () => {
  mocks.i18n.isRTL = true;
  mocks.window.width = 678;
  mocks.window.height = 466;
  mocks.insets = { top: 0, right: 84, bottom: 0, left: 0 };
  render(true);

  const fail = vi.fn();
  mocks.pan.touchesDown?.({ changedTouches: [{ x: 678 - 40 }] }, { fail });
  expect(fail).toHaveBeenCalledOnce();
  mocks.pan.touchesDown?.({ changedTouches: [{ x: 678 - 100 }] }, { fail });
  expect(fail).toHaveBeenCalledOnce();
});

it("passes the phone's own insets and width straight through", () => {
  let seen: unknown;
  function Capture() {
    seen = useContext(SafeAreaInsetsContext);
    return null;
  }
  render(true, <Capture />);

  expect(seen).toBe(mocks.insets);
  expect(mocks.drawerContent).toHaveLength(0);
});

it("tells the menu whether it is a sidebar and how wide", () => {
  render(true);
  act(() => openDrawer());
  expect(mocks.drawerContent.at(-1)).toMatchObject({ persistent: false, width: drawerWidth(411) });

  mocks.window.width = 900;
  mocks.window.height = 700;
  render(true);
  expect(mocks.drawerContent.at(-1)).toMatchObject({ persistent: true, width: 300 });
});
