// @vitest-environment jsdom
import type { Specialist, ThreadMessage } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../components/ui/screen-state",
  () => import("../../components/ui/screen-state.test-support"),
);

vi.mock("../../components/ui/row-accessories", () => ({ RowTile: () => null }));

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  push: vi.fn(),
  params: { current: {} as Record<string, string> },
  session: { generation: 0 },
  header: { current: undefined as undefined | { title?: string; action?: unknown } },
  streams: [] as Array<{ runId: string; onChange: () => void; signal: AbortSignal }>,
  listeners: new Map<string, Set<() => unknown>>(),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push }),
  useLocalSearchParams: () => mocks.params.current,
  useIsFocused: () => true,
  useFocusEffect: (effect: () => (() => void) | undefined) => useEffect(effect, [effect]),
}));
vi.mock("react-native", () => {
  const node =
    (tag: string) =>
    ({ children, onPress, accessibilityLabel }: Record<string, unknown>) =>
      createElement(
        tag,
        {
          "aria-label": accessibilityLabel as string | undefined,
          onClick: onPress as (() => void) | undefined,
        },
        children as ReactNode,
      );
  return {
    ActivityIndicator: () => createElement("progress"),
    FlatList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent,
    }: {
      data?: unknown[];
      renderItem: (info: { item: unknown }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
    }) =>
      createElement(
        "div",
        null,
        ListHeaderComponent,
        data?.length
          ? data.map((item, index) => createElement("div", { key: index }, renderItem({ item })))
          : ListEmptyComponent,
      ),
    Platform: { OS: "ios" },
    Pressable: node("button"),
    ScrollView: node("div"),
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    Text: node("span"),
    useWindowDimensions: () => ({ fontScale: 1 }),
    View: node("div"),
  };
});
vi.mock("@rakazo/chat-ui/native", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) =>
    createElement("p", { "data-markdown": "" }, children),
}));
vi.mock("../native/native", () => ({
  native: new Proxy({}, { get: (_, key) => String(key) }),
  useThemedStyles: (create: () => unknown) => create(),
  useResolvedAppearance: () => "light",
}));
vi.mock("../appearance/appearance", () => ({
  mobileTokens: () => new Proxy({}, { get: (_, key) => String(key) }),
}));
vi.mock("../appearance/ripple", () => ({ androidRipple: () => undefined }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../navigation/screen-header", () => ({
  useScreenHeader: (header: { title?: string; action?: unknown }) => {
    mocks.header.current = header;
  },
}));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../api/user-error", () => ({ errorText: (error: Error) => error.message }));
vi.mock("../i18n/i18n", () => ({ useDateLocale: () => "en-US" }));
vi.mock("../../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement("button", { type: "button", onClick: onPress }, label),
}));
vi.mock("../api/roster-signals", () => ({
  useSpaceChanges: (kind: string, onChange: () => unknown, enabled: boolean) => {
    useEffect(() => {
      if (!enabled) return;
      const listeners = mocks.listeners.get(kind) ?? new Set();
      mocks.listeners.set(kind, listeners);
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    }, [kind, onChange, enabled]);
  },
}));
vi.mock("../api/api-live", () => ({
  subscribeSpecialist: (runId: string, onChange: () => void, signal: AbortSignal) => {
    mocks.streams.push({ runId, onChange, signal });
    return new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
  },
}));
vi.mock("../api/api", () => ({
  rpc: mocks.rpc,
  currentApiBase: () => "https://api.example",
  selectedSpaceId: () => "space-a",
  captureApiRequestContext: async () => ({
    apiBase: "https://api.example",
    headers: { "x-rakazo-space-id": "space-a" },
    sessionGeneration: mocks.session.generation,
  }),
}));
vi.mock("../api/session", () => ({
  currentSessionGeneration: () => mocks.session.generation,
}));

const { default: SpecialistsScreen } = await import("../../app/specialists");
const { default: SpecialistScreen } = await import("../../app/specialist");
const { queryClient } = await import("../query/query");

// Cache updates reach the screen inside act instead of on a later timer.
notifyManager.setScheduler((callback) => callback());

const specialist = (overrides: Partial<Specialist> = {}): Specialist => ({
  runId: "run-1",
  cardMessageId: "card-1",
  name: "Researcher",
  task: "Compare the vendors",
  status: "running",
  progress: "Reading the second quote",
  result: null,
  startedAt: "2026-01-01T10:00:00.000Z",
  endedAt: null,
  profileId: null,
  profileName: null,
  profileVersion: null,
  ...overrides,
});
const message = (id: string, role: "user" | "bot", text: string) =>
  ({ id, role, blocks: [{ kind: "text", text }] }) as unknown as ThreadMessage;

let container: HTMLDivElement;
let root: Root;
let listed: Specialist[];
let detail: Specialist & { transcript: ThreadMessage[] | null };

const calls = (proc: string) => mocks.rpc.mock.calls.filter(([name]) => name === proc);
const text = () => container.textContent ?? "";
const settle = () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : flush());
/** Draws the screen and waits for the reads it starts. */
async function render(screen: () => ReactNode) {
  await act(async () => {
    root.render(screen());
    await settle();
  });
}
const signal = (kind: string) =>
  act(async () => {
    await Promise.allSettled([...(mocks.listeners.get(kind) ?? [])].map((listener) => listener()));
    await settle();
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.session.generation += 1;
  mocks.params.current = {};
  mocks.header.current = undefined;
  mocks.streams.length = 0;
  listed = [specialist()];
  detail = { ...specialist(), transcript: null };
  mocks.rpc.mockImplementation(async (proc: string) => {
    if (proc === "specialists/list") return structuredClone(listed);
    if (proc === "specialists/get") return structuredClone(detail);
    if (proc === "specialists/stop") return { ok: true };
    throw new Error(`Unexpected ${proc}`);
  });
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  mocks.listeners.clear();
  queryClient.clear();
});

describe("specialists list", () => {
  it("names each specialist with a status word, its task and what it is doing while it works", async () => {
    listed = [
      specialist(),
      specialist({
        runId: "run-2",
        cardMessageId: "card-2",
        name: "Writer",
        task: "Draft the memo",
        status: "waiting",
        progress: null,
      }),
      specialist({
        runId: "run-3",
        cardMessageId: "card-3",
        name: "Analyst",
        status: "completed",
        progress: "Stale line",
        result: "Done",
      }),
      specialist({ runId: "run-4", cardMessageId: "card-4", name: "Checker", status: "failed" }),
      specialist({ runId: "run-5", cardMessageId: "card-5", name: "Planner", status: "stopped" }),
    ];
    await render(() => createElement(SpecialistsScreen));
    const rows = [...container.querySelectorAll("button")].map((row) => row.textContent);
    expect(rows).toEqual([
      "ResearcherWorkingCompare the vendorsReading the second quote",
      "WriterNeeds youDraft the memo",
      "AnalystDoneCompare the vendors",
      "CheckerFailedCompare the vendors",
      "PlannerStoppedCompare the vendors",
    ]);
  });

  it("opens a specialist from its row", async () => {
    await render(() => createElement(SpecialistsScreen));
    await act(async () => container.querySelector("button")!.click());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/specialist",
      params: { runId: "run-1" },
    });
  });

  it("reads again when a specialist moves on or a run starts or ends, never on a timer", async () => {
    vi.useFakeTimers();
    try {
      await render(() => createElement(SpecialistsScreen));
      expect(calls("specialists/list")).toHaveLength(1);
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(calls("specialists/list")).toHaveLength(1);

      listed = [specialist({ status: "completed", progress: null, result: "Done" })];
      await signal("specialists");
      expect(calls("specialists/list")).toHaveLength(2);
      expect(text()).toContain("Done");

      await signal("runs");
      expect(calls("specialists/list")).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the failure with a way to try again", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("Offline"));
    await render(() => createElement(SpecialistsScreen));
    expect(text()).toBe("OfflineRetry");
    await act(async () => container.querySelector("button")!.click());
    expect(text()).toContain("Researcher");
  });

  it("keeps loaded specialist rows accessible when a refresh fails", async () => {
    await render(() => createElement(SpecialistsScreen));
    mocks.rpc.mockRejectedValueOnce(new Error("Offline"));
    await signal("specialists");

    expect(text()).toContain("May be out of date");
    expect(text()).toContain("Last sync");
    expect(text()).toContain("Offline");
    const row = container.querySelector('button[aria-label^="Researcher"]');
    expect(row?.getAttribute("aria-label")).toContain("Reading the second quote");
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Retry sync")
        ?.click(),
    );
    expect(text()).not.toContain("Offline");
  });
});

describe("specialist detail", () => {
  it("shows a working specialist with its progress and a native Stop that stops it", async () => {
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toContain("Working");
    expect(text()).toContain("Compare the vendors");
    expect(text()).toContain("Reading the second quote");
    expect(mocks.header.current?.title).toBe("Researcher");
    const action = mocks.header.current?.action as { label: string; onPress: () => void };
    expect(action.label).toBe("Stop");
    await act(async () => action.onPress());
    expect(calls("specialists/stop")[0]?.[1]).toEqual({ runId: "run-1" });
  });

  it("names the profile a run was made from only when the run goes by another name", async () => {
    detail = {
      ...specialist({ profileId: "p1", profileName: "Vendor analyst", profileVersion: 2 }),
      transcript: null,
    };
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toContain("Vendor analyst");

    act(() => root.unmount());
    root = createRoot(container);
    queryClient.clear();
    detail = { ...detail, name: "Vendor analyst" };
    await render(() => createElement(SpecialistScreen));
    expect(text().match(/Vendor analyst/g)).toBeNull();
  });

  it("shows a finished specialist's report as markdown and offers no Stop", async () => {
    detail = {
      ...specialist({ status: "completed", progress: null, result: "**Vendor B** wins" }),
      transcript: null,
    };
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toContain("Done");
    expect(container.querySelector("[data-markdown]")?.textContent).toBe("**Vendor B** wins");
    expect(mocks.header.current?.action).toBeNull();
  });

  it("shows a report only once when it is the specialist's entire conversation", async () => {
    const result = "**Vendor B** wins";
    detail = {
      ...specialist({ status: "completed", progress: null, result }),
      transcript: [message("m1", "bot", result)],
    };
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(
      [...container.querySelectorAll("[data-markdown]")].map((node) => node.textContent),
    ).toEqual([result]);
  });

  it("shows its own conversation when the server sends it, and no conversation when it sends none", async () => {
    detail = {
      ...specialist({ status: "completed", progress: null, result: null }),
      transcript: [
        message("m1", "user", "Compare the vendors"),
        message("m2", "bot", "Vendor B is cheaper"),
        message("m3", "bot", "   "),
      ],
    };
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(
      [...container.querySelectorAll("span, [data-markdown]")].map((turn) => turn.textContent),
    ).toEqual(["Done", "Compare the vendors", "Compare the vendors", "Vendor B is cheaper"]);

    act(() => root.unmount());
    root = createRoot(container);
    queryClient.clear();
    detail = { ...detail, transcript: null };
    await render(() => createElement(SpecialistScreen));
    expect(container.querySelector("[data-markdown]")).toBeNull();
    expect(text()).toBe("DoneCompare the vendors");
  });

  it("finds the specialist a chat card stands for", async () => {
    mocks.params.current = { cardMessageId: "card-1" };
    await render(() => createElement(SpecialistScreen));
    expect(calls("specialists/get")[0]?.[1]).toEqual({ runId: "run-1" });
    expect(text()).toContain("Reading the second quote");
  });

  it("opens an up-to-date run without carrying over a failed list refresh", async () => {
    await render(() => createElement(SpecialistsScreen));
    mocks.rpc.mockRejectedValueOnce(new Error("Offline"));
    await signal("specialists");
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toContain("Reading the second quote");
    expect(text()).not.toContain("Retry sync");
  });

  it("retires the cached report and Stop action when the run disappears", async () => {
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    mocks.rpc.mockRejectedValueOnce(
      Object.assign(new Error("Gone"), { code: "specialist_not_found" }),
    );
    await signal("specialists");
    expect(text()).toBe("Specialist not found");
    expect(mocks.header.current).toEqual({ title: "Specialists", action: null });

    mocks.rpc.mockRejectedValueOnce(new Error("Offline"));
    await signal("specialists");
    expect(text()).toBe("OfflineRetry");
    expect(mocks.header.current?.action).toBeNull();
  });

  it("says so when the specialist is no longer there, instead of waiting", async () => {
    mocks.params.current = { cardMessageId: "card-gone" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toBe("Specialist not found");
    expect(calls("specialists/get")).toHaveLength(0);

    act(() => root.unmount());
    root = createRoot(container);
    queryClient.clear();
    mocks.rpc.mockImplementation(async (proc: string) => {
      throw Object.assign(new Error("Specialist not found"), {
        code: proc === "specialists/get" ? "NOT_FOUND" : "INTERNAL",
      });
    });
    mocks.params.current = { runId: "run-9" };
    await render(() => createElement(SpecialistScreen));
    expect(text()).toBe("Specialist not found");
  });

  it("reads again on the specialists signal and each change of its own stream", async () => {
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    expect(calls("specialists/get")).toHaveLength(1);
    expect(mocks.streams.map((stream) => stream.runId)).toEqual(["run-1"]);

    detail = { ...detail, progress: "Writing the summary" };
    await signal("specialists");
    expect(calls("specialists/get")).toHaveLength(2);
    expect(text()).toContain("Writing the summary");

    detail = { ...detail, progress: "Checking the numbers" };
    await act(async () => mocks.streams[0]!.onChange());
    expect(calls("specialists/get")).toHaveLength(3);
    expect(text()).toContain("Checking the numbers");

    act(() => root.unmount());
    expect(mocks.streams[0]!.signal.aborted).toBe(true);
    root = createRoot(container);
  });

  it("shows a failed stop with a way to dismiss it", async () => {
    mocks.params.current = { runId: "run-1" };
    await render(() => createElement(SpecialistScreen));
    mocks.rpc.mockImplementationOnce(async () => {
      throw new Error("Could not stop");
    });
    const action = mocks.header.current?.action as { onPress: () => void };
    await act(async () => action.onPress());
    expect(text()).toContain("Could not stop");
    expect(text()).not.toContain("May be out of date");
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.click());
    expect(text()).not.toContain("Could not stop");
  });
});
