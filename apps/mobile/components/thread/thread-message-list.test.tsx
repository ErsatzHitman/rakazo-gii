// @vitest-environment jsdom

import type { ComponentProps, ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallKeyboardContext } from "../../lib/calls/call-keyboard-context";
import { threadColumnPadding, threadHeaderClearance } from "../../lib/thread/scroll/thread-edges";
import type { ThreadListScroll } from "../../lib/thread/scroll/thread-list-scroll";
import { ThreadComposerDock } from "./thread-composer-dock";
import { ThreadMessageList } from "./thread-message-list";

const native = vi.hoisted(() => ({
  os: "ios",
  density: 2,
  flat: null as Record<string, unknown> | null,
  scroll: null as Record<string, unknown> | null,
}));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    ActivityIndicator: () => null,
    FlatList: (props: Record<string, unknown>) => {
      native.flat = props;
      return createElement("div", { "data-list": "flat" });
    },
    PixelRatio: { get: () => native.density },
    Platform: {
      get OS() {
        return native.os;
      },
    },
    ScrollView: (props: Record<string, unknown> & { children?: ReactNode }) => {
      native.scroll = props;
      return createElement(
        "div",
        { "data-list": "scroll", style: flatten(props.style) },
        props.children,
      );
    },
    StyleSheet: { create: <T,>(styles: T) => styles },
    View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
      createElement("div", { style: flatten(style) }, children),
  };
});

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 48 }),
}));
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const transition = {
    duration: () => transition,
    easing: () => transition,
    withInitialValues: () => transition,
  };
  return {
    default: { View },
    Easing: { bezier: vi.fn() },
    FadeOut: transition,
    LinearTransition: transition,
    ZoomIn: transition,
    useReducedMotion: () => true,
    useAnimatedStyle: (style: () => unknown) => style(),
    interpolate: (progress: number, _: number[], [start, end]: [number, number]) =>
      start + (end - start) * progress,
  };
});
vi.mock("./thread-edge-fade", () => ({ ThreadEdgeFade: () => null }));
vi.mock("../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../composer/composer-reply-preview", () => ({ ComposerReplyPreview: () => null }));
vi.mock("../composer/reply-dismiss-button", () => ({ ReplyDismissButton: () => null }));

vi.mock("@rakazo/core", () => ({
  threadWindowMessages: (messages: unknown[]) => messages,
}));

vi.mock("./thread-scroll-surface", () => ({
  ThreadScrollSurface: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("./thread-list-controls", () => ({
  JumpToLatestButton: ({ insetEnd, bottomInset }: { insetEnd: number; bottomInset: number }) =>
    createElement("div", { "data-inset-end": String(insetEnd), "data-bottom": bottomInset }),
}));

vi.mock("../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({ mutedForeground: "muted" }),
}));

type ListProps = ComponentProps<typeof ThreadMessageList>;

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return (style as Record<string, unknown>) ?? {};
}

function scroll(overrides: { showPinnedPage?: boolean; detached?: boolean } = {}) {
  return {
    helperViewport: { current: null },
    pinnedList: { current: null },
    list: { current: null },
    showPinnedPage: overrides.showPinnedPage ?? false,
    pinnedTarget: null,
    pinnedNewerCursor: null,
    behavior: { current: { onLayout: () => undefined, jumpToLatest: () => undefined } },
    state: { detached: overrides.detached ?? false, unread: false },
    jumpTarget: null,
    performScroll: () => undefined,
    follow: () => undefined,
    liveListHandlers: {},
  } as unknown as ThreadListScroll;
}

function listProps(
  overrides: Partial<ListProps> & { showPinnedPage?: boolean; detached?: boolean } = {},
): ListProps {
  const { showPinnedPage, detached, ...rest } = overrides;
  return {
    scroll: scroll({ showPinnedPage, detached }),
    pinnedListHandlers: {} as ListProps["pinnedListHandlers"],
    threadKey: "thread-1",
    headerClearance: { padding: 80, minHeight: 80 },
    bottomInset: 0,
    columnPadding: threadColumnPadding({ left: 40, right: 8 }, false),
    visibleMessages: [],
    liveItems: [],
    renderItem: () => null,
    renderMessageRow: () => createElement("div"),
    loadEarlierControl: null,
    failedSendBubbles: null,
    errorNotice: null,
    workingFooter: null,
    loadingNewer: false,
    showLatest: () => undefined,
    ...rest,
  };
}

let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  native.os = "ios";
  native.density = 2;
  native.flat = null;
  native.scroll = null;
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  container.remove();
});

it("pads message content and leaves the live list frame on the screen edge", async () => {
  const root = createRoot(container);
  await act(async () => root.render(createElement(ThreadMessageList, listProps())));
  const frame = flatten(native.flat?.style);
  const content = flatten(native.flat?.contentContainerStyle);
  expect(frame).toEqual({ flex: 1 });
  expect(content).toMatchObject({ paddingStart: 56, paddingEnd: 24, paddingBottom: 80 });
  await act(async () => root.unmount());
});

it("pads a pinned page the same way and keeps the jump button on the column edge", async () => {
  const root = createRoot(container);
  await act(async () =>
    root.render(createElement(ThreadMessageList, listProps({ showPinnedPage: true }))),
  );
  const frame = flatten(native.scroll?.style);
  const content = flatten(native.scroll?.contentContainerStyle);
  expect(frame).toEqual({ flex: 1 });
  expect(content).toMatchObject({ paddingStart: 56, paddingEnd: 24, paddingTop: 80 });
  expect(container.querySelector("[data-inset-end]")?.getAttribute("data-inset-end")).toBe("24");
  await act(async () => root.unmount());
});

it("swaps the live list's side padding for Android's mirrored inverted list only", async () => {
  native.os = "android";
  const root = createRoot(container);
  await act(async () => root.render(createElement(ThreadMessageList, listProps())));
  const live = flatten(native.flat?.contentContainerStyle);
  expect(live).toMatchObject({ paddingStart: 24, paddingEnd: 56 });
  await act(async () =>
    root.render(createElement(ThreadMessageList, listProps({ showPinnedPage: true }))),
  );
  const pinned = flatten(native.scroll?.contentContainerStyle);
  expect(pinned).toMatchObject({ paddingStart: 56, paddingEnd: 24 });
  await act(async () => root.unmount());
});

it("reserves only an overlay's height in live and pinned content and jump offsets", async () => {
  const root = createRoot(container);
  for (const showPinnedPage of [false, true]) {
    for (const [os, bottomInset] of [
      ["android", 0],
      ["ios", 164],
      ["ios", 220],
    ] as const) {
      native.os = os;
      const headerClearance = threadHeaderClearance(os === "android" ? 0 : 76);
      const props = listProps({
        showPinnedPage,
        detached: true,
        headerClearance,
        bottomInset,
      });
      await act(async () => root.render(createElement(ThreadMessageList, props)));
      const viewport = container.querySelector("[data-list]")?.parentElement;
      expect(viewport?.style.marginBottom).toBe("");
      expect(viewport?.style.flexGrow).toBe("1");
      expect(viewport?.style.overflow).toBe(os === "android" ? "hidden" : "");
      expect(container.querySelector("[data-bottom]")?.getAttribute("data-bottom")).toBe(
        String(bottomInset),
      );
      const list = showPinnedPage ? native.scroll : native.flat;
      expect(flatten(list?.contentContainerStyle)).toMatchObject(
        showPinnedPage
          ? { paddingTop: headerClearance.padding, paddingBottom: bottomInset + 72 }
          : { paddingTop: bottomInset + 16, paddingBottom: headerClearance.padding },
      );
    }
  }
  await act(async () => root.unmount());
});

it("lets the Android list share the available height with the actual animated dock and capped notice", async () => {
  native.os = "android";
  const root = createRoot(container);
  const props = listProps({ headerClearance: threadHeaderClearance(0) });
  const onHeight = vi.fn();
  function render(
    progress: number,
    { rootOwnsBottom = false, hidden = false, selecting = false } = {},
  ) {
    return act(async () =>
      root.render(
        <CallKeyboardContext.Provider value={rootOwnsBottom}>
          <ThreadMessageList {...props} />
          <ThreadComposerDock
            hidden={hidden}
            headerHeight={0}
            keyboardProgress={
              { value: progress } as ComponentProps<typeof ThreadComposerDock>["keyboardProgress"]
            }
            columnPadding={props.columnPadding}
            notice="Notice"
            onHeight={onHeight}
            replyTarget={null}
            replyAuthor=""
            replyQuote={null}
            onDismissReply={vi.fn()}
            attachmentNotice={null}
            attachments={[]}
            onRemoveAttachment={vi.fn()}
            selectionBar={selecting ? "Selection" : undefined}
          >
            Draft
          </ThreadComposerDock>
        </CallKeyboardContext.Provider>,
      ),
    );
  }
  await render(0);
  const [list, notice, dock] = Array.from(container.children) as HTMLElement[];
  expect(list?.style.flexGrow).toBe("1");
  expect(notice?.style.maxHeight).toBe("25%");
  expect(dock?.style.flexShrink).toBe("1");
  expect(dock?.style.paddingBottom).toBe("60px");
  await render(0.5);
  expect(dock?.style.paddingBottom).toBe("36px");
  await render(1);
  expect(dock?.style.paddingBottom).toBe("12px");
  await render(0, { rootOwnsBottom: true });
  expect(dock?.style.paddingBottom).toBe("12px");
  await render(0, { hidden: true });
  expect(dock?.style.display).toBe("none");
  await render(0, { hidden: true, selecting: true });
  expect(dock?.style.display).toBe("flex");
  expect(onHeight).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("matches Android's inclusive integer follow threshold to the 80-point scroll boundary", async () => {
  const root = createRoot(container);
  for (const [os, dpi, threshold] of [
    ["ios", 320, 80],
    ["android", 315, 157], // The next pixel is beyond 80dp.
    ["android", 408, 204], // A float density can put an exact boundary just below an integer.
  ] as const) {
    native.os = os;
    native.density = Math.fround(dpi / 160);
    await act(async () => root.render(createElement(ThreadMessageList, listProps())));
    expect(native.flat?.maintainVisibleContentPosition).toMatchObject({
      autoscrollToTopThreshold: threshold,
    });
  }
  await act(async () => root.unmount());
});
