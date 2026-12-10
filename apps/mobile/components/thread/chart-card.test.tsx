// @vitest-environment jsdom

import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../lib/query/query";
import { ChartCard } from "./chart-card";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../lib/api/api", () => ({
  rpc,
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "http://api.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({ muted: "token-muted", mutedForeground: "token-muted-foreground" }),
}));
vi.mock("react-native", () => {
  const view = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    View: view,
    Pressable: ({
      children,
      accessibilityLabel,
    }: {
      children?: ReactNode;
      accessibilityLabel?: string;
    }) => createElement("div", { "aria-label": accessibilityLabel }, children),
    Image: ({ source }: { source: { uri: string } }) => createElement("img", { src: source.uri }),
    ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
      createElement("span", { "aria-label": accessibilityLabel }),
    StyleSheet: { create: <T,>(styles: T) => styles },
    useWindowDimensions: () => ({ width: 390 }),
  };
});

notifyManager.setScheduler((callback) => callback());

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  rpc.mockReset();
  queryClient.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const block = { kind: "chart" as const, name: "plot-123.png", spec: {}, data: [] };

async function render() {
  await act(async () =>
    root.render(
      createElement(ChartCard, {
        block,
        blockIndex: 1,
        messageId: "message-1",
        target: { botId: "bot-1" },
        actionProps: {},
        fallback: createElement("span", null, "[chart: plot-123.png]"),
      }),
    ),
  );
}

it("shows the server's drawing of the chart, named for screen readers", async () => {
  rpc.mockResolvedValue({ pngBase64: "AAAA", width: 960, height: 600 });
  await render();
  expect(rpc).toHaveBeenCalledWith(
    "threads/chartImage",
    { botId: "bot-1", messageId: "message-1", blockIndex: 1 },
    expect.anything(),
  );
  expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
  expect(container.querySelector('[aria-label="plot-123.png"]')).not.toBeNull();
  expect(container.textContent).toBe("");
});

it("falls back to the message text when the chart cannot be drawn", async () => {
  rpc.mockRejectedValue(new Error("Request failed"));
  await render();
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toBe("[chart: plot-123.png]");
});
