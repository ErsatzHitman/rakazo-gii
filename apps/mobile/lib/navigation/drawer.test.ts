import { expect, it, vi } from "vitest";
import {
  clearDrawerHome,
  drawerEngaged,
  drawerHome,
  drawerOpen,
  engageDrawer,
  openDrawer,
  publishDrawerHome,
} from "./drawer";

const home = {
  chief: { id: "chief", name: "Chief of Staff" },
  specialists: false,
  menu: { title: "", detail: [], actions: [], onAction: vi.fn() },
};

it("keeps the navigation drawer open as its conversation details arrive", () => {
  const owner = Symbol();
  try {
    publishDrawerHome(owner, home);
    openDrawer();
    publishDrawerHome(owner, { ...home, specialists: true });

    expect(drawerOpen()).toBe(true);
    expect(drawerHome()?.specialists).toBe(true);
  } finally {
    clearDrawerHome(owner);
  }
});

it("clears navigation state when the conversation is replaced, ignoring an older cleanup", () => {
  const before = Symbol();
  const after = Symbol();
  try {
    publishDrawerHome(before, home);
    openDrawer();
    publishDrawerHome(after, home);
    clearDrawerHome(before);

    expect(drawerOpen()).toBe(false);
    expect(drawerEngaged()).toBe(false);
    expect(drawerHome()).toBe(home);
  } finally {
    clearDrawerHome(after);
  }
});

it("does not engage the drawer after its conversation has unmounted", () => {
  const owner = Symbol();
  publishDrawerHome(owner, home);
  clearDrawerHome(owner);

  engageDrawer();
  openDrawer();

  expect(drawerEngaged()).toBe(false);
});
