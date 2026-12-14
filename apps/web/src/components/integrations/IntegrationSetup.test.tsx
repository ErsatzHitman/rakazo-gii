// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IntegrationSetup } from "./IntegrationSetup";

const api = vi.hoisted(() => ({
  capabilities: { catalogSearch: vi.fn() },
  mcp: { servers: { list: vi.fn() }, assignments: { list: vi.fn() } },
}));

vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));
const connectMcpEndpoint = vi.hoisted(() => vi.fn());

vi.mock("../../lib/integrations/mcp-connect", () => ({ connectMcpEndpoint }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : "") + part, ""),
  }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.capabilities.catalogSearch.mockReset().mockResolvedValue({ enabled: true, results: [] });
  connectMcpEndpoint.mockReset();
  client = new QueryClient();
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
});

async function render(botId?: string) {
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <IntegrationSetup botId={botId} />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
}

it("does not search on open without a query", async () => {
  await render();
  expect(host.querySelector("input")?.value).toBe("");
  expect(host.textContent).not.toContain("No remote MCP servers found");
  expect(api.capabilities.catalogSearch).not.toHaveBeenCalled();
});

async function editQuery(query: string) {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function searchCatalog(query: string) {
  await editQuery(query);
  await act(async () =>
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await act(flush);
}

const tracker = {
  enabled: true,
  results: [
    {
      domain: "tracker.example",
      name: "Tracker",
      description: "",
      pageUrl: null,
      surfaces: [
        {
          slug: "tracker-mcp",
          kind: "mcp",
          source: "https://mcp.tracker.example/mcp",
          auth: { type: "oauth", headerName: null, note: null },
        },
      ],
    },
  ],
};

async function connectTracker() {
  api.capabilities.catalogSearch.mockResolvedValue(tracker);
  await render("bot-1");
  await searchCatalog("tracker");
  await vi.waitFor(() => expect(host.textContent).toContain("Tracker"));
  const connect = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Connect" && !button.closest("details"),
  );
  await act(async () => connect?.click());
}

it("drops a pending search on edit and ignores its answer after the next search", async () => {
  const first = deferred<typeof tracker>();
  api.capabilities.catalogSearch.mockReturnValueOnce(first.promise);
  await render();
  await searchCatalog("tracker");
  await editQuery("calendar");
  expect(host.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(false);
  await searchCatalog("calendar");
  await act(async () => first.resolve(tracker));
  await act(flush);
  expect(host.textContent).toContain("No remote MCP servers found");
  expect(host.textContent).not.toContain("Tracker");
});

it("removes the previous result on edit and lets a failed search retry the same text", async () => {
  api.capabilities.catalogSearch
    .mockResolvedValueOnce(tracker)
    .mockRejectedValueOnce(new Error("Offline"));
  await render();
  await searchCatalog("tracker");
  expect(host.textContent).toContain("Tracker");
  await editQuery("other");
  expect(host.textContent).not.toContain("Tracker");
  await searchCatalog("other");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain("No remote MCP servers found");
  await searchCatalog("other");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("No remote MCP servers found");
});

it("fails promptly offline and waits for an explicit retry after reconnecting", async () => {
  const online = onlineManager.isOnline();
  api.capabilities.catalogSearch
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(tracker);
  await render();
  try {
    onlineManager.setOnline(false);
    await searchCatalog("tracker");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(false);
    onlineManager.setOnline(true);
    await act(flush);
    expect(api.capabilities.catalogSearch).toHaveBeenCalledOnce();
    await searchCatalog("tracker");
  } finally {
    onlineManager.setOnline(online);
  }
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("Tracker");
});

it("does not report a delayed connection error against an edited search", async () => {
  const first = deferred<string>();
  connectMcpEndpoint.mockReturnValueOnce(first.promise);
  await connectTracker();
  await editQuery("calendar");
  await act(async () => first.reject(new Error("Offline")));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("signs in to a catalog server for the bot", async () => {
  connectMcpEndpoint.mockResolvedValue("connected");
  await connectTracker();
  expect(connectMcpEndpoint).toHaveBeenCalledWith(
    {
      name: "Tracker",
      endpoint: "https://mcp.tracker.example/mcp",
      botId: "bot-1",
    },
    api,
    undefined,
  );
  expect(host.textContent).toContain("Connected");
});

it("connects a catalog server that needs no sign-in", async () => {
  connectMcpEndpoint.mockResolvedValue("authorization_not_requested");
  await connectTracker();
  expect(host.textContent).toContain("Connected");
});

it("leaves a catalog server unconnected when sign-in is cancelled", async () => {
  connectMcpEndpoint.mockResolvedValue("cancelled");
  await connectTracker();
  expect(host.textContent).not.toContain("Connected");
});

it("does not offer a catalog server that needs a key", async () => {
  api.capabilities.catalogSearch.mockResolvedValue({
    enabled: true,
    results: [
      {
        domain: "keyed.example",
        name: "Keyed",
        description: "",
        pageUrl: null,
        surfaces: [
          {
            slug: "keyed-mcp",
            kind: "mcp",
            source: "https://mcp.keyed.example/mcp",
            auth: { type: "bearer", headerName: null, note: null },
          },
        ],
      },
    ],
  });
  await render();
  await searchCatalog("keyed");
  await vi.waitFor(() => expect(host.textContent).toContain("No remote MCP servers found"));
});
