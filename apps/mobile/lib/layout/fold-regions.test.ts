// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Region = { x: number; y: number; width: number; height: number };

const hinge: Region = { x: 337, y: 0, width: 0, height: 800 };

function fakeModule(initial: Region[] | Promise<Region[]> = []) {
  const handlers = new Set<(event: { regions: Region[] }) => void>();
  const addListener = vi.fn((_event: string, handler: (event: { regions: Region[] }) => void) => {
    handlers.add(handler);
    return { remove: vi.fn(() => handlers.delete(handler)) };
  });
  return {
    handlers,
    addListener,
    module: { addListener, getRegions: vi.fn(() => Promise.resolve(initial)) },
    emit: (regions: Region[]) => {
      for (const handler of handlers) handler({ regions });
    },
  };
}

async function load(nativeModule: unknown) {
  vi.resetModules();
  vi.doMock("expo-modules-core", () => ({ requireOptionalNativeModule: () => nativeModule }));
  return import("./fold-regions");
}

function mount(useFoldRegions: () => Region[]) {
  const seen: { current: Region[] } = { current: [] };
  function Probe() {
    seen.current = useFoldRegions();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  return {
    seen,
    render: () => act(async () => root.render(createElement(Probe))),
    unmount: () => act(async () => root.unmount()),
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.doUnmock("expo-modules-core");
  vi.unstubAllGlobals();
});

it("returns no fold on a binary without the optional module", async () => {
  const { useFoldRegions } = await load(null);
  const probe = mount(useFoldRegions);
  await probe.render();
  expect(probe.seen.current).toEqual([]);
  await probe.unmount();
});

it("follows the native module through a fold and an unfold", async () => {
  const fake = fakeModule();
  const { useFoldRegions } = await load(fake.module);
  const probe = mount(useFoldRegions);
  await probe.render();
  await act(async () => fake.emit([hinge]));
  expect(probe.seen.current).toEqual([hinge]);
  await act(async () => fake.emit([]));
  expect(probe.seen.current).toEqual([]);
  await probe.unmount();
});

it("shares one native listener between consumers and removes it after the last unmounts", async () => {
  const fake = fakeModule();
  const { useFoldRegions } = await load(fake.module);
  const first = mount(useFoldRegions);
  const second = mount(useFoldRegions);
  await first.render();
  await second.render();
  expect(fake.addListener).toHaveBeenCalledTimes(1);
  await act(async () => fake.emit([hinge]));
  expect(second.seen.current).toEqual([hinge]);
  await first.unmount();
  expect(fake.handlers.size).toBe(1);
  await second.unmount();
  expect(fake.handlers.size).toBe(0);
});

it("lets a change event win over the initial read that resolves later", async () => {
  const initial = deferred<Region[]>();
  const fake = fakeModule(initial.promise);
  const { useFoldRegions } = await load(fake.module);
  const probe = mount(useFoldRegions);
  await probe.render();
  await act(async () => fake.emit([hinge]));
  await act(async () => initial.resolve([]));
  expect(probe.seen.current).toEqual([hinge]);
  await probe.unmount();
});
