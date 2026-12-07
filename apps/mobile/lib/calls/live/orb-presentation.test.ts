import type { LiveOrbState } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import {
  levelSpeed,
  ORB_CROSSFADE_MS,
  ORB_LEVEL_ATTACK_MS,
  ORB_LEVEL_CAP,
  ORB_LEVEL_RELEASE_MS,
  orbPresentation,
  smoothSpeed,
} from "./orb-presentation";

const STATES: LiveOrbState[] = [
  "connecting",
  "speaking",
  "awaiting",
  "working",
  "muted",
  "listening",
];

describe("orb presentation", () => {
  it("maps each state to what it shows and what drives its speed", () => {
    expect(orbPresentation("speaking", false)).toMatchObject({ level: "out", spin: 0 });
    expect(orbPresentation("listening", false)).toMatchObject({ level: "mic" });
    expect(orbPresentation("working", false).spin).toBeGreaterThan(0);
    expect(orbPresentation("awaiting", false)).toMatchObject({ ringOpacity: 1, level: "none" });
    expect(orbPresentation("muted", false).ringOpacity).toBeLessThan(
      orbPresentation("listening", false).ringOpacity,
    );
    for (const state of STATES) {
      expect(orbPresentation(state, false).crossfadeMs).toBe(ORB_CROSSFADE_MS);
    }
  });

  it("shows one still frame without a crossfade under reduced motion", () => {
    for (const state of STATES) {
      const still = orbPresentation(state, true);
      expect(still).toMatchObject({ spin: 0, level: "none", crossfadeMs: 0 });
      expect(still.ringOpacity).toBe(orbPresentation(state, false).ringOpacity);
      expect(still.coreScale).toBe(orbPresentation(state, false).coreScale);
    }
  });

  it("speeds up with level but never past the cap", () => {
    expect(levelSpeed(0)).toBe(1);
    expect(levelSpeed(0.5)).toBeCloseTo(1 + 0.5 * (ORB_LEVEL_CAP - 1));
    expect(levelSpeed(1)).toBe(ORB_LEVEL_CAP);
    expect(levelSpeed(7)).toBe(ORB_LEVEL_CAP);
    expect(levelSpeed(-1)).toBe(1);
  });

  it("attacks in 80 ms and releases in 300 ms", () => {
    expect(smoothSpeed(1, 1.3, ORB_LEVEL_ATTACK_MS)).toBe(1.3);
    expect(smoothSpeed(1.3, 1, ORB_LEVEL_ATTACK_MS)).toBeGreaterThan(1);
    expect(smoothSpeed(1.3, 1, ORB_LEVEL_RELEASE_MS)).toBe(1);
    expect(smoothSpeed(1, 1.3, 0)).toBe(1);
  });
});
