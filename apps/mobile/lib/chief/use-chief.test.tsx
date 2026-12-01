// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  saveChief: vi.fn(),
  selectInitialSpace: vi.fn(async () => true),
  generation: 1,
}));

vi.mock("expo-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../api/api", () => ({
  rpc: mocks.rpc,
  currentApiBase: () => "https://api.example",
  selectedSpaceId: () => "space-1",
}));
vi.mock("../api/api-server", () => ({ selectInitialSpace: mocks.selectInitialSpace }));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => mocks.generation }));
vi.mock("../billing/billing", () => ({ isPaywallShown: () => false }));
vi.mock("../billing/referral", () => ({ forgetReferrals: vi.fn(), rememberReferral: vi.fn() }));
vi.mock("../i18n/device-timezone", () => ({ checkDeviceTimezone: vi.fn(async () => undefined) }));
vi.mock("../i18n/i18n", () => ({ getActiveUiLocale: () => "en" }));
vi.mock("../notifications/app-badge", () => ({ appBadgeGeneration: () => 1 }));
vi.mock("../spaces/organizations", () => ({ ensureOrganizations: vi.fn(async () => undefined) }));
vi.mock("../thread/saved-chats", () => ({ saveChief: mocks.saveChief }));

const { useChief } = await import("./use-chief");
const { forgetChiefRequests } = await import("./first-chief");

const me = { userId: "user-1", spaceId: "space-1", name: "Ada", billingEnabled: false };
const chief = { id: "chief-1", name: "Chief of Staff", kind: "chief" };
const navigation = (bots: unknown[]) => ({
  current: { id: "space-1", bots, groups: [], botSections: [], firstBotDue: false },
  spaces: [{ id: "space-1", name: "Home" }],
});

let state: ReturnType<typeof useChief>;
let root: Root;
function Probe() {
  state = useChief();
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  mocks.generation += 1;
  forgetChiefRequests();
});
afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
});

async function load() {
  await act(async () => root.render(createElement(Probe)));
  await act(async () => {
    await state.load();
    await flush();
  });
}

it("opens the one assistant the Space lists and keeps it for the next launch", async () => {
  mocks.rpc.mockImplementation(async (proc: string) => {
    if (proc === "spaces/list") return navigation([chief]);
    if (proc === "me") return me;
    throw new Error(`Unexpected ${proc}`);
  });
  await load();
  expect(state.chief).toEqual(chief);
  expect(state.me).toEqual(me);
  expect(mocks.rpc).not.toHaveBeenCalledWith("onboarding/firstBot");
  expect(mocks.saveChief).toHaveBeenCalledOnce();
});

it("asks the server for the Chief of Staff once when the Space has none, then reads again", async () => {
  let bots: unknown[] = [];
  mocks.rpc.mockImplementation(async (proc: string) => {
    if (proc === "spaces/list") return navigation(bots);
    if (proc === "me") return me;
    if (proc === "onboarding/firstBot") {
      bots = [chief];
      return { botId: chief.id };
    }
    throw new Error(`Unexpected ${proc}`);
  });
  await load();
  expect(mocks.rpc.mock.calls.filter(([proc]) => proc === "onboarding/firstBot")).toHaveLength(1);
  expect(state.chief).toEqual(chief);
  expect(state.creatingChief).toBe(false);
});

it("says what failed and has no assistant when the Space cannot be read", async () => {
  mocks.rpc.mockRejectedValue(new Error("Offline"));
  await load();
  expect(state.chief).toBeNull();
  expect(state.loadFailure?.message).toBe("Offline");
});
