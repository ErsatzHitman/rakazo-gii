import { bestEffort } from "@rakazo/logging/best-effort";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useSyncExternalStore } from "react";

export type FoldRegion = { x: number; y: number; width: number; height: number };
type FoldModule = {
  getRegions(): Promise<FoldRegion[]>;
  addListener(
    event: "onChange",
    listener: (event: { regions: FoldRegion[] }) => void,
  ): { remove(): void };
};

/** Optional so an updated bundle also runs on binaries built before fold support. */
const nativeFold = requireOptionalNativeModule<FoldModule>("RakazoFoldRegions");

const noRegions: FoldRegion[] = [];
const listeners = new Set<() => void>();
let regions = noRegions;
let subscription: { remove(): void } | null = null;

function publish(next: FoldRegion[]) {
  regions = next;
  for (const listener of listeners) listener();
}

function startListening(fold: FoldModule) {
  let changed = false;
  const own = fold.addListener("onChange", (event) => {
    changed = true;
    publish(event.regions);
  });
  subscription = own;
  void bestEffort("fold regions", fold.getRegions()).then((initial) => {
    if (initial && !changed && subscription === own) publish(initial);
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (nativeFold && listeners.size === 1) startListening(nativeFold);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    subscription?.remove();
    subscription = null;
    regions = noRegions;
  };
}

const getRegions = () => regions;

export function useFoldRegions(): FoldRegion[] {
  return useSyncExternalStore(subscribe, getRegions, getRegions);
}
