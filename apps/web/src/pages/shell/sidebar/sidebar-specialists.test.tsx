// @vitest-environment jsdom
import type { Specialist } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { spaceChanged } from "../../../lib/query/space-changes";
import { SidebarSpecialists } from "./sidebar-specialists";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
vi.mock("@rakazo/ui-web", () => ({
  SectionHeading: ({ children }: { children: ReactNode }) => <h3>{children}</h3>,
}));
const specialists = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { specialists };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
    SPACE_SELECTED_EVENT: "space-selected",
  };
});

function specialist(
  fields: Partial<Specialist> & Pick<Specialist, "runId" | "status">,
): Specialist {
  return {
    cardMessageId: `card-${fields.runId}`,
    name: "Researcher",
    task: "Find three sources",
    profileId: null,
    profileName: null,
    profileVersion: null,
    progress: null,
    result: null,
    startedAt: "2026-12-01T00:00:00.000Z",
    endedAt: null,
    ...fields,
  };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const onOpen = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createQueryRoot(host);
  onOpen.mockReset();
  specialists.list.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const show = async (selectedRunId?: string) => {
  await act(async () =>
    root.render(<SidebarSpecialists selectedRunId={selectedRunId} onOpen={onOpen} />),
  );
  await settle();
};
const settle = () => act(async () => void (await flush()));
const rows = () => [...host.querySelectorAll<HTMLElement>('[data-testid="specialist-row"]')];

it("shows nothing while there are no specialists", async () => {
  await show();
  expect(host.querySelector('[data-testid="sidebar-specialists"]')).toBeNull();
  expect(host.textContent).toBe("");
});

it("lists specialists in the server's order with a status word or live progress", async () => {
  specialists.list.mockResolvedValue([
    specialist({
      runId: "run-1",
      name: "Analyst",
      status: "running",
      progress: "Reading the filing",
    }),
    specialist({ runId: "run-2", name: "Writer", status: "waiting" }),
    specialist({ runId: "run-3", name: "Editor", status: "failed" }),
    specialist({ runId: "run-4", name: "Scout", status: "completed" }),
    specialist({ runId: "run-5", name: "Planner", status: "stopped" }),
  ]);
  await show();
  expect(host.querySelector("h3")?.textContent).toBe("Specialists");
  expect(
    rows().map((row) => [
      row.querySelector("span[dir]")?.textContent,
      row.dataset.specialistStatus,
      row.querySelector('[data-testid="specialist-status"]')?.textContent,
    ]),
  ).toEqual([
    ["Analyst", "running", "Reading the filing"],
    ["Writer", "waiting", "Needs you"],
    ["Editor", "failed", "Failed"],
    ["Scout", "completed", "Done"],
    ["Planner", "stopped", "Stopped"],
  ]);
  expect(rows()[0]?.textContent).toContain("Find three sources");
});

it("says Working while a running specialist has no progress yet", async () => {
  specialists.list.mockResolvedValue([specialist({ runId: "run-1", status: "running" })]);
  await show();
  expect(rows()[0]?.querySelector('[data-testid="specialist-status"]')?.textContent).toBe(
    "Working",
  );
});

it("marks the open specialist and opens one on click", async () => {
  specialists.list.mockResolvedValue([
    specialist({ runId: "run-1", status: "running" }),
    specialist({ runId: "run-2", name: "Writer", status: "waiting" }),
  ]);
  await show("run-2");
  expect(rows().map((row) => row.getAttribute("aria-current"))).toEqual([null, "true"]);
  await act(async () => rows()[0]!.click());
  expect(onOpen).toHaveBeenCalledWith("run-1");
});

it("reads the list again when the server signals a change", async () => {
  await show();
  expect(specialists.list).toHaveBeenCalledTimes(1);
  specialists.list.mockResolvedValue([specialist({ runId: "run-1", status: "running" })]);
  await act(async () => {
    await spaceChanged("specialists", root.queryClient);
  });
  await settle();
  expect(specialists.list).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(1);
});

it("reads the list again when a run starts or ends", async () => {
  await show();
  await act(async () => {
    await spaceChanged("runs", root.queryClient);
  });
  await settle();
  expect(specialists.list).toHaveBeenCalledTimes(2);
});
