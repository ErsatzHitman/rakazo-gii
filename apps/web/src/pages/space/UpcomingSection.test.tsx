// @vitest-environment jsdom

import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({ upcoming: { list: vi.fn(), cancel: vi.fn() } }));
vi.mock("../../lib/query/rpc", () => ({
  rpc: rpcMock,
  rpcForSpace: () => rpcMock,
  createSpaceRpc: () => rpcMock,
  selectedSpaceId: () => null,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    i18n: { locale: "en" },
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, index) => text + part + String(values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { UpcomingSection } from "./UpcomingSection";

let queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpcMock.upcoming.list.mockReset();
  rpcMock.upcoming.cancel.mockReset();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <UpcomingSection botId="bot-fixture" />
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}

const task = (id: string, name: string) => ({ id, name, runAt: "2027-01-07T12:00:00.000Z" });

it("shows nothing when the Chief has nothing coming up", async () => {
  rpcMock.upcoming.list.mockResolvedValue([]);
  await mount();
  expect(host.querySelector('[data-testid="bot-upcoming"]')).toBeNull();
});

it("lists each task by name with its time and cancels one by id", async () => {
  rpcMock.upcoming.list
    .mockResolvedValueOnce([task("a", "Prepare for the 10:00 meeting"), task("b", "Prepare for B")])
    .mockResolvedValue([task("b", "Prepare for B")]);
  rpcMock.upcoming.cancel.mockResolvedValue({ ok: true });
  await mount();
  expect(host.textContent).toContain("Prepare for the 10:00 meeting");
  expect(host.textContent).toContain("Jan");
  const cancel = host.querySelector<HTMLButtonElement>(
    '[aria-label="Cancel Prepare for the 10:00 meeting"]',
  )!;
  await act(async () => cancel.click());
  await act(flush);
  expect(rpcMock.upcoming.cancel).toHaveBeenCalledExactlyOnceWith({
    botId: "bot-fixture",
    id: "a",
  });
  expect(host.textContent).not.toContain("Prepare for the 10:00 meeting");
  expect(host.textContent).toContain("Prepare for B");
});

it("says the cancel failed and keeps the task", async () => {
  const first = deferred<void>();
  rpcMock.upcoming.list.mockResolvedValue([task("a", "Prepare for A")]);
  rpcMock.upcoming.cancel.mockImplementation(async () => {
    await first.promise;
    throw new Error("conflict");
  });
  await mount();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Cancel Prepare for A"]')!.click(),
  );
  first.resolve();
  await act(flush);
  expect(host.textContent).toContain("Could not cancel");
  expect(host.textContent).toContain("Prepare for A");
});

it("shows the first five tasks until Show more", async () => {
  rpcMock.upcoming.list.mockResolvedValue(
    Array.from({ length: 7 }, (_, index) => task(`id-${index}`, `Task ${index}`)),
  );
  await mount();
  expect(host.textContent).not.toContain("Task 5");
  await act(async () =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === "Show more")!.click(),
  );
  expect(host.textContent).toContain("Task 6");
});
