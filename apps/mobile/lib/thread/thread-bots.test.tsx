// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rpc } from "../api/api";
import type { MobileBot } from "../api/mobile-types";
import { queryClient } from "../query/query";
import { loadSavedChief } from "./saved-chats";
import { useThreadBots } from "./thread-bots";

vi.mock("../api/api", () => ({ rpc: vi.fn() }));
vi.mock("./saved-chats", () => ({ loadSavedChief: vi.fn(async () => null) }));
vi.mock("../query/query", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  return { queryClient: new QueryClient(), rpcQuery: (proc: string) => ({ queryKey: [proc] }) };
});

describe("thread bots refresh", () => {
  let root: Root;
  let state: ReturnType<typeof useThreadBots>;
  const activeBotId = { current: undefined as string | undefined };
  function Thread({ botId }: { botId: string }) {
    activeBotId.current = botId;
    state = useThreadBots({ botId, activeBotId });
    return null;
  }
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot(document.createElement("div"));
    vi.mocked(rpc).mockImplementation(async () => []);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("starts from the bots the last load in this Space read and keeps them when a refresh matches", async () => {
    const bots = [{ id: "bot-1", name: "Chief of Staff" }] as MobileBot[];
    vi.mocked(rpc).mockImplementation(async () => structuredClone(bots));
    await act(async () => root.render(createElement(Thread, { botId: "bot-1" })));
    await act(async () => {
      await state.refreshBots();
    });
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));

    await act(async () => root.render(createElement(Thread, { botId: "bot-1" })));
    const shown = state.bots;
    expect(shown).toEqual(bots);
    expect(state.rosterLoaded).toBe(false);
    await act(async () => {
      await state.refreshBots();
    });
    expect(state.bots).toBe(shown);
    expect(state.rosterLoaded).toBe(true);
  });

  it("keeps the newest answer in the cache when an older refresh answers last", async () => {
    const older = deferred<MobileBot[]>();
    const newer = deferred<MobileBot[]>();
    const pending = [older, newer];
    vi.mocked(rpc).mockImplementation(async () => pending.shift()!.promise);
    await act(async () => root.render(createElement(Thread, { botId: "bot-1" })));
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = state.refreshBots();
      second = state.refreshBots();
    });
    await act(async () => {
      newer.resolve([{ id: "bot-1", name: "Newest" }] as MobileBot[]);
      await second;
      older.resolve([{ id: "bot-1", name: "Stale" }] as MobileBot[]);
      await first;
    });

    expect(queryClient.getQueryData(["bots/list"])).toEqual([{ id: "bot-1", name: "Newest" }]);
  });

  it("uses the Chief of Staff saved on this device when offline", async () => {
    const saved = { id: "bot-1", name: "Chief of Staff" } as MobileBot;
    vi.mocked(loadSavedChief).mockResolvedValueOnce({ bot: saved, me: {} } as never);
    vi.mocked(rpc).mockRejectedValue(new Error("offline"));
    await act(async () => root.render(createElement(Thread, { botId: "bot-1" })));
    await act(async () => {
      await state.refreshBots();
    });
    expect(state.bots).toEqual([saved]);
    expect(state.rosterLoaded).toBe(true);
  });

  it("keeps the last answer when a later refresh fails", async () => {
    const bots = [{ id: "bot-1", name: "Chief of Staff" }] as MobileBot[];
    vi.mocked(rpc).mockResolvedValueOnce(bots).mockRejectedValue(new Error("offline"));
    await act(async () => root.render(createElement(Thread, { botId: "bot-1" })));
    await act(async () => {
      await state.refreshBots();
    });
    await act(async () => {
      await state.refreshBots();
    });
    expect(state.bots).toEqual(bots);
    expect(loadSavedChief).not.toHaveBeenCalled();
  });
});
