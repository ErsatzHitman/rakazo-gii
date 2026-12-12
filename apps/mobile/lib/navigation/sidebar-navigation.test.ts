import { beforeEach, expect, it, vi } from "vitest";
import type { DrawerHome } from "./drawer";
import { clearDrawerHome, drawerOpen, openDrawer, publishDrawerHome } from "./drawer";
import { openFromSidebar } from "./sidebar-navigation";

const router = { push: vi.fn(), dismissTo: vi.fn() };
const routines = { pathname: "/routines", params: { botId: "bot-1" } } as const;
const owner = Symbol("home");

beforeEach(() => {
  vi.clearAllMocks();
  clearDrawerHome(owner);
});

const open = (pathname: string, persistent: boolean, href: string | typeof routines | null) =>
  openFromSidebar(router, { href, persistent, pathname });

it("closes the slide-over and pushes the place", () => {
  publishDrawerHome(owner, { chief: null } as DrawerHome);
  openDrawer();

  open("/", false, routines);

  expect(drawerOpen()).toBe(false);
  expect(router.push).toHaveBeenCalledWith(routines);
});

it("only closes the slide-over for the conversation", () => {
  open("/routines", false, null);

  expect(router.push).not.toHaveBeenCalled();
  expect(router.dismissTo).not.toHaveBeenCalled();
});

it("pushes from the conversation beside a sidebar", () => {
  open("/", true, routines);

  expect(router.push).toHaveBeenCalledWith(routines);
});

it("returns to the conversation before opening another place, so the stack is the conversation and the place", () => {
  open("/pages", true, routines);

  expect(router.dismissTo).toHaveBeenCalledWith("/");
  expect(router.push).toHaveBeenCalledWith(routines);
  expect(router.dismissTo.mock.invocationCallOrder[0]).toBeLessThan(
    router.push.mock.invocationCallOrder[0] ?? 0,
  );
});

it("opens the list from one of its own child routes", () => {
  open("/routine-runs", true, routines);

  expect(router.dismissTo).toHaveBeenCalledWith("/");
  expect(router.push).toHaveBeenCalledWith(routines);
});

it("does nothing for the place already shown", () => {
  open("/routines", true, routines);
  open("/account", true, "/account");

  expect(router.dismissTo).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

it("returns to the conversation from any place", () => {
  open("/routines", true, null);
  open("/", true, null);

  expect(router.dismissTo).toHaveBeenCalledOnce();
  expect(router.dismissTo).toHaveBeenCalledWith("/");
});
