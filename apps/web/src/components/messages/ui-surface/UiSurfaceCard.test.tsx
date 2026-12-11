// @vitest-environment jsdom

import type { ThreadMessage, UiSurface } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    i18n: { locale: "en" },
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  }),
}));
const links = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useExternalLinkOpener: () => ({ open: links.open, dialog: null }),
}));
const rpc = vi.hoisted(() => ({ threads: { uiAction: vi.fn(async () => ({ ok: true })) } }));
vi.mock("../../../lib/query/rpc", () => ({
  rpc,
  rpcForSpace: () => rpc,
  createSpaceRpc: () => rpc,
  selectedSpaceId: () => null,
}));

import { UiSurfaceCard } from "./UiSurfaceCard";

type UiBlock = Extract<ThreadMessage["blocks"][number], { kind: "ui" }>;

const trip: UiSurface = {
  title: "Trip planner",
  root: "root",
  data: { trip: { city: "lisbon", nights: 3 }, rate: 120 },
  components: [
    { id: "root", type: "Column", children: ["city", "nights", "late", "total", "go"] },
    {
      id: "city",
      type: "Select",
      bind: "/trip/city",
      label: "City",
      required: true,
      options: [
        { value: "lisbon", label: "Lisbon" },
        { value: "porto", label: "Porto" },
      ],
    },
    { id: "nights", type: "NumberField", bind: "/trip/nights", label: "Nights", min: 1, max: 14 },
    { id: "late", type: "Toggle", bind: "/trip/late", label: "Late checkout" },
    {
      id: "total",
      type: "Text",
      text: {
        $format: {
          value: { $mul: [{ $path: "/trip/nights" }, { $path: "/rate" }] },
          as: "currency",
          currency: "EUR",
          digits: 0,
        },
      },
    },
    { id: "go", type: "Button", label: "Book", action: "book" },
  ],
  actions: { book: { type: "submit" } },
};

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpc.threads.uiAction.mockClear();
  links.open.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(surface: UiSurface, submitted?: UiBlock["submitted"]) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <UiSurfaceCard
          block={{ kind: "ui", surface, submitted }}
          messageId="message"
          target={{ botId: "bot" }}
        />
      </QueryClientProvider>,
    ),
  );
}

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((entry) => entry.textContent?.includes(name))!;

async function press(name: string) {
  await act(async () => button(name).click());
}

function typeInto(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("draws the surface and recomputes a text when an input changes", async () => {
  await render(trip);
  expect(container.textContent).toContain("Trip planner");
  expect(container.textContent).toContain("Lisbon");
  expect(container.textContent).toContain("€360");
  typeInto(container.querySelector<HTMLInputElement>('input[type="number"]')!, "5");
  expect(container.textContent).toContain("€600");
});

it("runs a local action without sending anything", async () => {
  await render({
    root: "root",
    data: { shown: 1 },
    components: [
      { id: "root", type: "Column", children: ["count", "more"] },
      { id: "count", type: "Text", text: { $path: "/shown" } },
      { id: "more", type: "Button", label: "Show more", action: "more" },
    ],
    actions: { more: { type: "set", path: "/shown", value: { $add: [{ $path: "/shown" }, 5] } } },
  });
  await press("Show more");
  expect(container.textContent).toContain("6");
  expect(rpc.threads.uiAction).not.toHaveBeenCalled();
});

it("sends the inputs' values to the thread when Book is pressed", async () => {
  await render(trip);
  await press("Book");
  expect(rpc.threads.uiAction).toHaveBeenCalledWith({
    botId: "bot",
    messageId: "message",
    submission: {
      action: "book",
      values: { "/trip/city": "lisbon", "/trip/nights": 3, "/trip/late": null },
    },
    clientNonce: expect.any(String),
  });
  expect(container.textContent).toContain("Sent");
});

it("shows why a required field blocks the send and sends nothing", async () => {
  await render({
    root: "root",
    components: [
      { id: "root", type: "Column", children: ["name", "go"] },
      { id: "name", type: "TextField", bind: "/name", label: "Name", required: true },
      { id: "go", type: "Button", label: "Save", action: "save" },
    ],
    actions: { save: { type: "submit" } },
  });
  await press("Save");
  expect(container.textContent).toContain("Required");
  expect(rpc.threads.uiAction).not.toHaveBeenCalled();
});

it("shows what was sent and holds the controls once the block is submitted", async () => {
  await render(trip, {
    action: "book",
    values: { "/trip/city": "porto", "/trip/nights": 7, "/trip/late": true },
    at: "2026-12-01T10:00:00.000Z",
  });
  expect(container.textContent).toContain("Sent");
  expect(container.textContent).toContain("€840");
  expect(container.querySelector<HTMLInputElement>('input[type="number"]')!.disabled).toBe(true);
  expect(button("Book").disabled).toBe(true);
});

it("lets the person use the surface again once the bot changes it after a send", async () => {
  await render(trip);
  await press("Book");
  expect(button("Book").disabled).toBe(true);
  await render({ ...trip, data: { ...trip.data, booked: true } });
  expect(container.textContent).not.toContain("Sent");
  expect(button("Book").disabled).toBe(false);
});

it("opens a link through the chat's link prompt", async () => {
  await render({
    root: "root",
    components: [{ id: "root", type: "Button", label: "Guide", action: "guide" }],
    actions: { guide: { type: "open", url: "https://example.test/guide" } },
  });
  await press("Guide");
  expect(links.open).toHaveBeenCalledWith("https://example.test/guide");
});
