// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { MorningBriefing, Routine } from "@rakazo/contracts";
import { MORNING_BRIEFING_UNAVAILABLE } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({
  morningBriefing: { get: vi.fn(), set: vi.fn() },
  routines: { list: vi.fn() },
  upcoming: { list: vi.fn() },
}));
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
      parts.reduce((text, part, index) => `${text}${values[index - 1] ?? ""}${part}`),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { BotRoutinesSection } from "./BotRoutinesSection";

let queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let host: HTMLDivElement;
let root: Root;
const onBriefingSaved = vi.fn(async () => undefined);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  queryClient.clear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpcMock.morningBriefing.get.mockReset();
  rpcMock.morningBriefing.set.mockReset();
  onBriefingSaved.mockClear();
  vi.unstubAllGlobals();
});

function routine(id: string, name: string): Routine {
  return {
    id,
    botId: "bot-fixture",
    name,
    prompt: "",
    crons: ["0 8 * * *"],
    timezone: "UTC",
    active: true,
    notify: true,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    watchState: null,
    lastRunAt: null,
    nextRunAt: null,
    endsAt: null,
    createdAt: "2027-01-01T00:00:00.000Z",
  } as Routine;
}

const briefing = (patch: Partial<MorningBriefing> = {}): MorningBriefing => ({
  available: true,
  enabled: false,
  time: null,
  routineId: null,
  ...patch,
});

async function mount(routines: Routine[] = []) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <BotRoutinesSection
          botId="bot-fixture"
          routines={{
            routines,
            loaded: true,
            onCreate: vi.fn(),
            onEdit: vi.fn(),
            onStop: vi.fn(),
            onToggle: vi.fn(),
            onBriefingSaved,
          }}
          onOpenAll={vi.fn()}
        />
      </QueryClientProvider>,
    ),
  );
  await act(() => vi.waitFor(() => expect(briefingSwitch()).not.toBeNull()));
}

const briefingSwitch = () =>
  host.querySelector<HTMLElement>('[role="switch"][aria-label="Morning briefing"]');

it("shows the switch being turned on until the save and the read after it finish", async () => {
  const saving = deferred<MorningBriefing>();
  rpcMock.morningBriefing.get
    .mockResolvedValueOnce(briefing())
    .mockResolvedValue(briefing({ enabled: true, time: "8:00 AM", routineId: "r1" }));
  rpcMock.morningBriefing.set.mockReturnValue(saving.promise);
  await mount();
  expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("false");

  await act(async () => briefingSwitch()!.click());
  expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("true");
  expect(briefingSwitch()?.hasAttribute("data-disabled")).toBe(true);
  expect(rpcMock.morningBriefing.set).toHaveBeenCalledExactlyOnceWith({
    enabled: true,
    timeZone: expect.any(String),
  });

  saving.resolve(briefing({ enabled: true, time: "8:00 AM", routineId: "r1" }));
  await act(() =>
    vi.waitFor(() => {
      expect(host.querySelector('[aria-label="Time of day"]')?.textContent).toContain("8:00 AM");
      expect(onBriefingSaved).toHaveBeenCalledOnce();
    }),
  );
});

it("shows why a save failed and gives the controls back", async () => {
  rpcMock.morningBriefing.get.mockResolvedValue(briefing());
  rpcMock.morningBriefing.set.mockRejectedValue(new Error("offline"));
  await mount();
  await act(async () => briefingSwitch()!.click());
  await act(() =>
    vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe("offline")),
  );
  expect(briefingSwitch()?.getAttribute("aria-checked")).toBe("false");
  expect(briefingSwitch()?.hasAttribute("data-disabled")).toBe(false);
});

it("drops the row when the save is refused because the Chief is no longer the viewer's", async () => {
  rpcMock.morningBriefing.get
    .mockResolvedValueOnce(briefing())
    .mockResolvedValue(briefing({ available: false }));
  rpcMock.morningBriefing.set.mockRejectedValue(
    Object.assign(new Error("Not available"), { code: MORNING_BRIEFING_UNAVAILABLE }),
  );
  await mount();
  await act(async () => briefingSwitch()!.click());
  await act(() =>
    vi.waitFor(() => expect(host.querySelector('[data-testid="morning-briefing"]')).toBeNull()),
  );
});

it("lists the briefing once, as its own row, and leaves it out of the preview and its count", async () => {
  rpcMock.morningBriefing.get.mockResolvedValue(
    briefing({ enabled: true, time: "8:00 AM", routineId: "r1" }),
  );
  await mount([routine("r1", "Morning briefing")]);
  expect(host.textContent?.match(/Morning briefing/g)).toHaveLength(1);
  // Only the briefing exists, so the list below it offers a new routine, not a second plus.
  expect(host.textContent).toContain("New routine");
  expect(host.querySelector('[aria-label="Create routine"]')).toBeNull();
});
