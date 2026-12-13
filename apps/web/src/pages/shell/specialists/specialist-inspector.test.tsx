// @vitest-environment jsdom
import type { SpecialistDetail } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { RpcClient } from "../../../lib/query/rpc";
import { SpecialistInspector } from "./specialist-inspector";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const specialists = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  stop: vi.fn(),
  subscribe: vi.fn(),
}));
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
const stream = vi.hoisted(() => ({
  onFrame: undefined as ((frame: { type: "change" | "heartbeat" }) => void) | undefined,
  stop: vi.fn(),
}));
vi.mock("../../../lib/query/follow-stream", () => ({
  followStream: (_open: unknown, onFrame: (frame: { type: "change" | "heartbeat" }) => void) => {
    stream.onFrame = onFrame;
    return stream.stop;
  },
}));

const message = (id: string, role: "user" | "bot", text: string) => ({
  id,
  role,
  blocks: [{ kind: "text", text }],
});

function detail(fields: Partial<SpecialistDetail> = {}): SpecialistDetail {
  return {
    runId: "run-1",
    cardMessageId: "card-1",
    name: "Researcher",
    task: "Find three sources",
    status: "running",
    progress: "Reading the filing",
    result: null,
    startedAt: "2026-12-01T00:00:00.000Z",
    endedAt: null,
    transcript: [],
    ...fields,
  } as SpecialistDetail;
}

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const onClose = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createQueryRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  onClose.mockReset();
  stream.onFrame = undefined;
  specialists.list.mockReset().mockResolvedValue([]);
  specialists.get.mockReset().mockResolvedValue(detail());
  specialists.stop.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await flush()));
const show = async () => {
  await act(async () =>
    root.render(
      <SpecialistInspector
        runId="run-1"
        rpc={{ specialists } as unknown as RpcClient}
        onClose={onClose}
      />,
    ),
  );
  await settle();
};
const text = (testId: string) => host.querySelector(`[data-testid="${testId}"]`)?.textContent;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent === label);

it("shows a loading status until the first detail arrives", async () => {
  const read = deferred<SpecialistDetail>();
  specialists.get.mockReturnValueOnce(read.promise);
  await show();
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  await act(async () => read.resolve(detail()));
  await settle();
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelector("h2")?.textContent).toBe("Researcher");
});

it("retries a failed first read in the open panel", async () => {
  specialists.get.mockRejectedValueOnce(new Error("Service unavailable"));
  await show();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => button("Try again")!.click());
  await settle();
  expect(text("specialist-progress")).toBe("Reading the filing");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("keeps the previous detail visible with a warning when a refresh fails", async () => {
  await show();
  specialists.get.mockRejectedValueOnce(new Error("Service unavailable"));
  await act(async () => stream.onFrame?.({ type: "change" }));
  await settle();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("May be out of date");
  expect(text("specialist-progress")).toBe("Reading the filing");
});

it("shows the working specialist's name, status, task and progress", async () => {
  await show();
  expect(host.querySelector("h2")?.textContent).toBe("Researcher");
  expect(text("specialist-status")).toBe("Working");
  expect(host.textContent).toContain("Find three sources");
  expect(text("specialist-progress")).toBe("Reading the filing");
  expect(host.querySelector('[data-testid="specialist-result"]')).toBeNull();
});

it("shows the report and its own conversation once it is done, without Stop", async () => {
  specialists.get.mockResolvedValue(
    detail({
      status: "completed",
      progress: null,
      result: "Three sources found.",
      transcript: [
        message("m1", "user", "Find three sources"),
        message("m2", "bot", "Searching now"),
        message("m3", "bot", "Three sources found."),
      ] as SpecialistDetail["transcript"],
    }),
  );
  await show();
  expect(text("specialist-status")).toBe("Done");
  expect(text("specialist-result")).toBe("Three sources found.");
  expect(host.querySelector('[data-testid="specialist-progress"]')).toBeNull();
  // The report is shown above, so the conversation lists only the other lines.
  expect(
    [...host.querySelectorAll('[data-testid="specialist-transcript"] li')].map(
      (li) => li.textContent,
    ),
  ).toEqual(["Find three sources", "Searching now"]);
  expect(button("Stop")).toBeUndefined();
});

it("stops a working specialist and reads it again", async () => {
  await show();
  await act(async () => button("Stop")!.click());
  await settle();
  expect(specialists.stop).toHaveBeenCalledWith({ runId: "run-1" });
  expect(specialists.get).toHaveBeenCalledTimes(2);
});

it("offers Stop to a specialist that needs the person", async () => {
  specialists.get.mockResolvedValue(detail({ status: "waiting" }));
  await show();
  expect(text("specialist-status")).toBe("Needs you");
  expect(button("Stop")).toBeDefined();
});

it("reads the detail again when its conversation changes, and not on a heartbeat", async () => {
  await show();
  expect(specialists.get).toHaveBeenCalledTimes(1);
  specialists.get.mockResolvedValue(detail({ progress: "Writing the summary" }));
  await act(async () => stream.onFrame?.({ type: "heartbeat" }));
  await settle();
  expect(specialists.get).toHaveBeenCalledTimes(1);
  await act(async () => stream.onFrame?.({ type: "change" }));
  await settle();
  expect(specialists.get).toHaveBeenCalledTimes(2);
  expect(text("specialist-progress")).toBe("Writing the summary");
});

it("leaves the conversation out for a person whose run it is not", async () => {
  specialists.get.mockResolvedValue(
    detail({ status: "completed", progress: null, result: "Done.", transcript: null }),
  );
  await show();
  expect(text("specialist-result")).toBe("Done.");
  expect(host.querySelector('[data-testid="specialist-transcript"]')).toBeNull();
});

it("closes itself when the specialist is gone", async () => {
  specialists.get.mockRejectedValue(
    Object.assign(new Error("missing"), { code: "specialist_not_found" }),
  );
  await show();
  await settle();
  expect(onClose).toHaveBeenCalled();
});

it("closes from its own button", async () => {
  await show();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Close panel"]')!.click(),
  );
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("names the profile only when the run has another name than it", async () => {
  specialists.get.mockResolvedValue(
    detail({ profileId: "p1", profileName: "Market researcher", profileVersion: 3 }),
  );
  await show();
  expect(text("specialist-profile-line")).toBe("Market researcher v3");
  specialists.get.mockResolvedValue(
    detail({ profileId: "p1", profileName: "Researcher", profileVersion: 3 }),
  );
  await act(async () => stream.onFrame?.({ type: "change" }));
  await settle();
  expect(host.querySelector('[data-testid="specialist-profile-line"]')).toBeNull();
});
