// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import {
  PreventRemovalProvider,
  RemovalPreventionProvider,
  useRoutesWithRemovalPrevented,
} from "expo-router/build/global-state/removalPrevention";
import { NavigationContext } from "expo-router/build/react-navigation/core/NavigationContext";
import type { StackNavigationState } from "expo-router/build/react-navigation/routers/StackRouter";
import { StackRouter } from "expo-router/build/react-navigation/routers/StackRouter";
import type {
  NavigationAction,
  ParamListBase,
} from "expo-router/build/react-navigation/routers/types";
import type { ComponentProps, ReactNode } from "react";
import { act, createElement, useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const releaseChoice = vi.fn();
  return {
    pending: { text: "https://example.com", files: [], arrivedAt: 0, generation: 1 } as unknown,
    cancel: vi.fn(),
    choose: vi.fn(() => releaseChoice),
    releaseChoice,
    breadcrumb: vi.fn(),
    report: vi.fn(),
    dropNextAction: false,
    protect: new Set<string>(),
    prevented: new Set<string>() as ReadonlySet<string>,
    listener: undefined as undefined | ((event: { data: { action: NavigationAction } }) => void),
    reportBlocked: undefined as undefined | ((action: NavigationAction) => void),
    bots: vi.fn<() => Promise<{ id: string }[]>>(),
  };
});
const stackRouter = StackRouter({ initialRouteName: "index" });
const config = {
  routeNames: ["index", "note", "share", "sign-in"],
  routeParamList: {},
  routeGetIdList: {},
};
let stack: StackNavigationState<ParamListBase>;
function shareOnStack(...under: string[]) {
  const names = [...under, "share"];
  stack = {
    stale: false,
    type: "stack",
    key: "app-stack",
    routeNames: config.routeNames,
    index: names.length - 1,
    routeKeySeq: names.length,
    routes: names.map((name) => ({ name, key: name })),
  };
}
// Dispatch reads the committed prevention registry, as the navigation reducer does.
// Disabling prevention schedules a React update; it cannot affect a same-tick dispatch.
const dispatch = (action: NavigationAction) => {
  if (state.dropNextAction) {
    state.dropNextAction = false;
    return;
  }
  const result = stackRouter.getStateForAction(
    stack,
    action as Parameters<typeof stackRouter.getStateForAction>[1],
    config,
  );
  if (!result || typeof result === "string") return;
  const removed = stack.routes.filter(
    (route) => !result.state.routes.some((next) => next.key === route.key),
  );
  if (removed.some((route) => state.protect.has(route.key))) return;
  if (removed.some((route) => state.prevented.has(route.key))) state.reportBlocked?.(action);
  else stack = result.state;
};
const navigation = {
  dispatch: (action: NavigationAction) => dispatch({ source: "share", ...action }),
  getState: () => stack,
  isFocused: () => stack.routes[stack.index]?.name === "share",
  addListener: (_type: string, listener: typeof state.listener) => {
    state.listener = listener;
    return () => {
      state.listener = undefined;
    };
  },
};
vi.mock("expo-router", async () => {
  const { usePreventRemove } = await import(
    "expo-router/build/react-navigation/core/usePreventRemove"
  );
  return {
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
    useIsFocused: () => navigation.isFocused(),
    useNavigation: () => navigation,
    usePreventRemove,
  };
});
vi.mock(
  "expo-router/react-navigation",
  () => import("expo-router/build/react-navigation/routers/StackRouter"),
);

function NavigationHarness() {
  state.prevented = useRoutesWithRemovalPrevented();
  const [blocked, setBlocked] = useState<NavigationAction>();
  state.reportBlocked = setBlocked;
  // Expo Router delivers removePrevented after the navigation report commits.
  useLayoutEffect(() => {
    if (blocked) state.listener?.({ data: { action: blocked } });
  }, [blocked]);
  return (
    <NavigationContext.Provider
      value={navigation as unknown as ComponentProps<typeof NavigationContext.Provider>["value"]}
    >
      <PreventRemovalProvider routeKey="share">
        <ShareRoute />
      </PreventRemovalProvider>
    </NavigationContext.Provider>
  );
}
vi.mock("../composer/incoming-share", () => ({
  getIncomingShare: () => state.pending,
  subscribeIncomingShare: () => () => {},
  cancelIncomingShare: state.cancel,
  chooseIncomingShareThread: state.choose,
}));
vi.mock("../native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../platform/monitoring", () => ({
  recordMobileShareAction: state.breadcrumb,
  reportMobileError: state.report,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  Text: ({ children }: { children: ReactNode }) => createElement("span", null, children),
  ScrollView: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  Image: () => null,
}));
vi.mock("../../components/native/glass-icon-button", () => ({
  GlassIconButton: ({ onPress }: { onPress: () => void }) =>
    createElement("button", { type: "button", onClick: onPress }, "Close"),
}));
vi.mock("../../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({ headers: {} }),
  rpc: state.bots,
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));

import ShareRoute from "../../app/share";
import { queryClient, rpcQuery } from "../query/query";

notifyManager.setScheduler((callback) => callback());
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
async function render() {
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(RemovalPreventionProvider, null, createElement(NavigationHarness))),
  );
}
const routeNames = () => stack.routes.map((route) => route.name);
const click = (index: number) => container.querySelectorAll("button")[index]?.click();
const chiefArrives = (id = "chief-1") => {
  state.bots.mockResolvedValue([{ id }]);
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.bots.mockReset().mockImplementation(() => deferred<{ id: string }[]>().promise);
  shareOnStack("index");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  queryClient.clear();
  state.pending = { text: "https://example.com", files: [], arrivedAt: 0, generation: 1 };
  state.protect.clear();
  state.dropNextAction = false;
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
describe("share route", () => {
  it("returns safely home when the share is absent or expired", async () => {
    state.pending = null;
    shareOnStack();
    await render();
    expect(routeNames()).toEqual(["index"]);
  });
  it("closes the picker without removing the screen underneath", async () => {
    shareOnStack("index", "note");
    state.protect.add("note");
    await render();
    await act(async () => click(0));
    expect(state.cancel).toHaveBeenCalledOnce();
    expect(routeNames()).toEqual(["index", "note"]);
  });
  it("preserves the pending share while redirecting to sign-in", async () => {
    await render();
    expect(state.prevented.has("share")).toBe(true);
    await act(async () => dispatch({ type: "REPLACE", payload: { name: "sign-in" } }));
    expect(routeNames()).toEqual(["index", "sign-in"]);
    expect(state.prevented.has("share")).toBe(false);
    expect(state.cancel).not.toHaveBeenCalled();
  });
  it("cancels on native back or dismissal", async () => {
    await render();
    await act(async () => dispatch({ type: "GO_BACK" }));
    expect(state.cancel).toHaveBeenCalledOnce();
    expect(routeNames()).toEqual(["index"]);
  });
  it("opens the Chief of Staff on its own while preserving a protected screen and the share", async () => {
    shareOnStack("index", "note");
    state.protect.add("note");
    const share = {
      text: "",
      files: [{ uri: "file:///shared/example.png", name: "example.png", mimeType: "image/png" }],
      arrivedAt: 0,
      generation: 1,
    };
    state.pending = share;
    chiefArrives();
    await render();
    expect(state.prevented.has("share")).toBe(false);
    expect(state.cancel).not.toHaveBeenCalled();
    expect(state.pending).toBe(share);
    expect(state.choose).toHaveBeenCalledExactlyOnceWith("chief-1");
    expect(routeNames()).toEqual(["index", "note", "index"]);
  });
  it("waits for the Chief of Staff and lets the person close the picker meanwhile", async () => {
    await render();
    expect(state.choose).not.toHaveBeenCalled();
    await act(async () => click(0));
    expect(state.cancel).toHaveBeenCalledOnce();
    expect(routeNames()).toEqual(["index"]);
  });
  it("keeps the share after a failed lookup and opens it once on a double retry", async () => {
    state.bots.mockRejectedValueOnce(new Error("offline"));
    await render();
    expect(container.textContent).toContain("https://example.com");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(routeNames()).toEqual(["index", "share"]);
    chiefArrives();
    await act(async () => {
      click(1);
      click(1);
    });
    expect(state.bots).toHaveBeenCalledTimes(2);
    expect(state.cancel).not.toHaveBeenCalled();
    expect(state.choose).toHaveBeenCalledExactlyOnceWith("chief-1");
    expect(state.breadcrumb).toHaveBeenCalledExactlyOnceWith("select");
    expect(routeNames()).toEqual(["index"]);
  });
  it("does not select a stale cached destination before the lookup finishes", async () => {
    const key = rpcQuery("bots/list").queryKey;
    queryClient.setQueryData([...key], [{ id: "old-chief" }], { updatedAt: 1 });
    chiefArrives();
    await render();
    expect(state.choose).toHaveBeenCalledExactlyOnceWith("chief-1");
  });
  it("rechecks an empty list immediately and ignores the result after cancellation", async () => {
    const retry = deferred<{ id: string }[]>();
    state.bots.mockResolvedValueOnce([]).mockReturnValueOnce(retry.promise);
    await render();
    expect(container.querySelectorAll("button")[1]?.textContent).toBe("Retry");
    await act(async () => {
      click(1);
      click(1);
    });
    expect(state.bots).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    await act(async () => click(0));
    await act(async () => retry.resolve([{ id: "chief-1" }]));
    expect(state.cancel).toHaveBeenCalledOnce();
    expect(state.choose).not.toHaveBeenCalled();
    expect(state.breadcrumb).toHaveBeenCalledExactlyOnceWith("close");
    expect(routeNames()).toEqual(["index"]);
  });
  it("reports dropped navigation and lets the user close the picker", async () => {
    vi.useFakeTimers();
    state.dropNextAction = true;
    chiefArrives();
    await render();
    expect(routeNames()).toEqual(["index", "share"]);
    expect(state.breadcrumb).toHaveBeenCalledWith("select");
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(state.releaseChoice).toHaveBeenCalledOnce();
    expect(state.report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), "mobile.share", {
      screen: "share",
      action: "select",
    });
    await act(async () => click(0));
    expect(routeNames()).toEqual(["index"]);
  });
  it("keeps the choice when navigation succeeded and the picker is still mounted", async () => {
    vi.useFakeTimers();
    chiefArrives();
    await render();
    expect(routeNames()).toEqual(["index"]);
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(state.releaseChoice).not.toHaveBeenCalled();
    expect(state.report).not.toHaveBeenCalled();
  });
  it("returns to the conversation under the picker without opening another", async () => {
    chiefArrives();
    await render();
    expect(routeNames()).toEqual(["index"]);
    expect(stack.routes[0]?.key).toBe("index");
  });
  it("chooses once however often it renders", async () => {
    chiefArrives();
    await render();
    await act(async () =>
      root.render(createElement(RemovalPreventionProvider, null, createElement(NavigationHarness))),
    );
    expect(state.choose).toHaveBeenCalledOnce();
    expect(state.cancel).not.toHaveBeenCalled();
  });
});
