// @vitest-environment jsdom
import type { Deferred } from "@rakazo/core/test-async";
import { deferred } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SearchSheet from "../../app/search";
import type * as Search from "./search";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

const state = vi.hoisted(() => ({
  search: vi.fn(),
  replace: vi.fn(),
  dismissTo: vi.fn(),
  back: vi.fn(),
  lifecycle: new Map<string, () => void>(),
  transitionStart: undefined as undefined | ((event: { data: { closing: boolean } }) => void),
  dismiss: vi.fn(),
  alert: vi.fn(),
  announce: vi.fn(),
  platform: { OS: "ios" },
}));
const message = {
  kind: "message" as const,
  botId: "bot-a",
  botName: "Chief of Staff",
  title: "Found note",
  snippet: "A **matching** line",
  messageId: "message-a",
};
const navigation = {
  addListener: (_event: string, listener: typeof state.transitionStart) => {
    state.transitionStart = listener;
    return () => {
      if (state.transitionStart === listener) state.transitionStart = undefined;
    };
  },
};
vi.mock("expo-router", () => ({
  useRouter: () => state,
  useNavigation: () => navigation,
  useFocusEffect: (effect: () => () => void) =>
    useEffect(() => {
      const cleanup = effect();
      state.lifecycle.set("blur", cleanup);
      return cleanup;
    }, [effect]),
}));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://example.test",
  selectedSpaceId: () => "space-a",
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("./search", async (importOriginal) => ({
  ...(await importOriginal<typeof Search>()),
  querySpaceSearch: state.search,
}));
vi.mock("../appearance/appearance", () => ({
  mobileTokens: () => ({}),
  resolveMobileAppearance: () => "dark",
}));
vi.mock("../native/native", () => ({
  native: {},
  useMobileTokens: () => ({}),
  useThemedStyles: (factory: () => unknown) => factory(),
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: state.dismiss },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/native/glass-icon-button", () => ({
  GlassIconButton: ({ testID, onPress }: { testID: string; onPress: () => void }) => (
    <button type="button" data-testid={testID} onClick={onPress}>
      Close
    </button>
  ),
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: state.announce },
  Platform: state.platform,
  Alert: { alert: state.alert },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 390 }),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
  TextInput: ({
    ref,
    value,
    onChangeText,
    testID,
    ...props
  }: {
    ref: React.Ref<HTMLInputElement>;
    value: string;
    onChangeText: (text: string) => void;
    testID: string;
  }) => (
    <input
      ref={ref}
      data-testid={testID}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
      data-keyboard={JSON.stringify(props)}
    />
  ),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data: { key: string }[];
    renderItem: (info: { item: unknown }) => ReactNode;
    ListEmptyComponent: ReactNode;
    ListFooterComponent?: ReactNode;
  }) => (
    <div>
      {data.length
        ? data.map((item) => <div key={item.key}>{renderItem({ item })}</div>)
        : ListEmptyComponent}
      {ListFooterComponent}
    </div>
  ),
}));
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.lifecycle.clear();
  state.platform.OS = "ios";
  state.search.mockResolvedValue([]);
  state.dismiss.mockResolvedValue(undefined);
  container = document.createElement("div");
  root = createRoot(container);
  act(() => root.render(<SearchSheet />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
/** A button by its label; a result row's label starts with its title and kind, then the preview. */
function row(label: string) {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"], button[aria-label^="${label}, "]`,
  )!;
}
async function type(text: string) {
  await act(async () => {
    const field = container.querySelector("input")!;
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it("shows nothing before typing and closes with the close button", async () => {
  expect(container.textContent).toBe("Close");
  expect(state.search).not.toHaveBeenCalled();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-testid="search-sheet-close"]')!.click(),
  );
  expect(state.back).toHaveBeenCalledOnce();
});
it("debounces typing, renders server hits and closes the sheet onto the message", async () => {
  state.search.mockResolvedValue([message, message]);
  await type("matching");
  expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTime(199));
  expect(state.search).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(1));
  expect(state.search).toHaveBeenCalledWith("matching", expect.any(AbortSignal));
  expect(container.querySelectorAll('button[aria-label^="Found note, Message, "]')).toHaveLength(1);
  expect(row("Found note, Message").textContent).toContain("Chief of Staff: A matching line");
  await act(async () => row("Found note, Message").click());
  expect(state.dismiss).toHaveBeenCalledOnce();
  expect(state.dismissTo).toHaveBeenCalledWith({
    pathname: "/",
    params: { messageId: "message-a" },
  });
  expect(state.dismiss.mock.invocationCallOrder[0]).toBeLessThan(
    state.dismissTo.mock.invocationCallOrder[0]!,
  );
});
it("leaves out conversation hits, which are the conversation already open", async () => {
  state.search.mockResolvedValue([{ ...message, kind: "conversation", title: "Chief of Staff" }]);
  await type("Chief");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.textContent).toContain("No results");
});
it("opens a routine hit in place of the sheet", async () => {
  state.search.mockResolvedValue([
    { ...message, kind: "routine", routineId: "routine-a", title: "Morning" },
  ]);
  await type("Morning");
  await act(async () => vi.advanceTimersByTime(200));
  await act(async () => row("Morning, Routine").click());
  expect(state.replace).toHaveBeenCalledWith({
    pathname: "/routine",
    params: { botId: "bot-a", botName: "Chief of Staff", routineId: "routine-a" },
  });
});
it("ignores stale server responses and clears when the query is emptied", async () => {
  let held!: Deferred<(typeof message)[]>;
  state.search.mockImplementationOnce(() => {
    held = deferred<(typeof message)[]>();
    return held.promise;
  });
  await type("first");
  await act(async () => vi.advanceTimersByTime(200));
  await type("second");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.textContent).toContain("No results");
  expect(state.announce).toHaveBeenCalledExactlyOnceWith("No results");
  await act(async () => held.resolve([message]));
  expect(row("Found note, Message")).toBeNull();
  await type("");
  expect(container.textContent).toBe("Close");
});
it("announces No results once when a finished query has no rows", async () => {
  await type("nothing");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.textContent).toContain("No results");
  expect(state.announce).toHaveBeenCalledExactlyOnceWith("No results");
});

it("says nothing while the query is still searching", async () => {
  const held = deferred<(typeof message)[]>();
  state.search.mockImplementationOnce(() => held.promise);
  await type("nothing");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(state.announce).not.toHaveBeenCalled();
  await act(async () => held.resolve([]));
  expect(state.announce).toHaveBeenCalledExactlyOnceWith("No results");
});

it("does not announce a failed search, which has its own alert", async () => {
  state.search.mockRejectedValueOnce(new Error("Search is unavailable right now"));
  await type("nothing");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Search is unavailable right now",
  );
  expect(state.announce).not.toHaveBeenCalled();
});

it("does not announce when the query is cleared mid-search", async () => {
  const held = deferred<(typeof message)[]>();
  state.search.mockImplementationOnce(() => held.promise);
  await type("nothing");
  await act(async () => vi.advanceTimersByTime(200));
  await type("");
  await act(async () => held.resolve([]));
  expect(container.textContent).not.toContain("No results");
  expect(state.announce).not.toHaveBeenCalled();
});

it("does not announce a query typed after clearing until its own search finishes", async () => {
  await type("nothing");
  await act(async () => vi.advanceTimersByTime(200));
  await type("");
  await type("nothing else");
  expect(state.announce).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTime(200));
  expect(state.announce).toHaveBeenCalledTimes(2);
  expect(state.announce).toHaveBeenLastCalledWith("No results");
});

it("says the search failed instead of no results, ignoring superseded and cleared requests", async () => {
  const pending: {
    resolve: (hits: (typeof message)[]) => void;
    reject: (error: unknown) => void;
  }[] = [];
  state.search.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  async function search(text: string) {
    await type(text);
    await act(async () => vi.advanceTimersByTime(200));
  }
  await search("first");
  await act(async () => pending[0]!.reject(new Error("Search is unavailable right now")));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Search is unavailable right now",
  );
  expect(container.textContent).not.toContain("No results");

  await act(async () =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click(),
  );
  expect(container.textContent).toBe("Close");
  expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTime(200));
  expect(state.search).toHaveBeenLastCalledWith("first", expect.any(AbortSignal));
  await act(async () => pending[1]!.resolve([]));
  expect(container.textContent).toBe("CloseNo results");
  expect(state.announce).toHaveBeenCalledExactlyOnceWith("No results");

  await search("Scout");
  expect(container.textContent).not.toContain("Search is unavailable right now");
  await act(async () => pending[2]!.reject(new Error("Search is unavailable right now")));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Search is unavailable right now",
  );

  await search("third");
  await search("fourth");
  await act(async () => pending[3]!.reject(new Error("Search is unavailable right now")));
  expect(container.textContent).toBe("Close");
  expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  await act(async () => pending[4]!.resolve([message]));
  expect(row("Found note, Message")).not.toBeNull();
  expect(container.textContent).not.toContain("Search is unavailable right now");

  await search("fifth");
  await type("");
  await act(async () => pending[5]!.reject(new Error("Search is unavailable right now")));
  expect(container.textContent).toBe("Close");
  expect(container.textContent).not.toContain("Search is unavailable right now");
  expect(state.search).toHaveBeenCalledTimes(6);
});
it("retries focus after the sheet attaches and keeps the native search keyboard options", () => {
  const field = container.querySelector("input")!;
  const focus = vi.spyOn(field, "focus");
  act(() => vi.advanceTimersByTime(350));
  expect(focus).toHaveBeenCalledOnce();
  expect(JSON.parse(field.dataset.keyboard!)).toMatchObject({
    autoFocus: true,
    autoCorrect: false,
    autoCapitalize: "none",
    returnKeyType: "search",
    keyboardAppearance: "dark",
    clearButtonMode: "while-editing",
    placeholder: "Search",
  });
});

it("clears the Android field", async () => {
  state.platform.OS = "android";
  await type("no match");
  await act(async () => row("Clear").click());
  expect(container.querySelector("input")!.value).toBe("");
});

it.each(["close", "blur", "unmount", "native dismissal"] as const)(
  "does not navigate when the sheet goes during keyboard dismissal: %s",
  async (how) => {
    state.search.mockResolvedValue([message]);
    await type("matching");
    await act(async () => vi.advanceTimersByTime(200));
    const pending = deferred();
    state.dismiss.mockReturnValueOnce(pending.promise);
    await act(async () => row("Found note, Message").click());
    if (how === "close") {
      await act(async () =>
        container.querySelector<HTMLButtonElement>('[data-testid="search-sheet-close"]')!.click(),
      );
    } else if (how === "native dismissal") {
      // The sheet is still focused: blur only follows once the dismissal animation ends.
      act(() => state.transitionStart?.({ data: { closing: true } }));
    } else if (how === "unmount") {
      act(() => root.unmount());
    } else {
      act(() => state.lifecycle.get("blur")!());
    }
    await act(async () => pending.resolve());
    expect(state.dismissTo).not.toHaveBeenCalled();
  },
);

it("opens results again after an abandoned dismissal gesture", async () => {
  state.search.mockResolvedValue([message]);
  await type("matching");
  await act(async () => vi.advanceTimersByTime(200));
  act(() => state.transitionStart?.({ data: { closing: true } }));
  act(() => state.transitionStart?.({ data: { closing: false } }));
  await act(async () => row("Found note, Message").click());
  expect(state.dismissTo).toHaveBeenCalledOnce();
});
