import { describe, expect, it } from "vitest";
import { MAX_ORB_SPEED, ORB_STATES, orbSpeed, smoothLevel, stepOrb, stillFrame } from "./orb-frame";

describe("stepOrb", () => {
  it("crossfades to the target without overshooting", () => {
    let frame = stillFrame("listening");
    let previous = 0;
    let elapsed = 0;
    for (; elapsed < 300; elapsed += 16) {
      frame = stepOrb(frame, 16, "speaking", 0);
      expect(frame.weights.speaking).toBeGreaterThanOrEqual(previous);
      expect(frame.weights.speaking).toBeLessThanOrEqual(1);
      expect(frame.weights.listening).toBeGreaterThanOrEqual(0);
      previous = frame.weights.speaking;
    }
    // One time constant of a 300 ms crossfade covers about two thirds of the way.
    expect(frame.weights.speaking).toBeGreaterThan(0.55);
    expect(frame.weights.speaking).toBeLessThan(0.75);

    for (; elapsed < 3_000; elapsed += 16) frame = stepOrb(frame, 16, "speaking", 0);
    expect(frame.weights).toEqual(stillFrame("speaking").weights);
  });

  it("never runs faster than the speed cap, however loud", () => {
    expect(orbSpeed(0)).toBe(1);
    expect(orbSpeed(0.5)).toBeCloseTo(1.15);
    expect(orbSpeed(10)).toBe(MAX_ORB_SPEED);
    expect(MAX_ORB_SPEED).toBe(1.3);
    const frame = stepOrb(stillFrame("speaking"), 1_000, "speaking", 10);
    expect(frame.phase).toBeCloseTo(1.3);
  });

  it("starts with every layer hidden but the target", () => {
    for (const state of ORB_STATES) {
      const weights = stillFrame(state).weights;
      expect(Object.values(weights).filter((weight) => weight === 1)).toHaveLength(1);
      expect(weights[state]).toBe(1);
    }
  });
});

describe("smoothLevel", () => {
  it("rises faster than it falls", () => {
    const risen = smoothLevel(0, 1, 50);
    const fallen = 1 - smoothLevel(1, 0, 50);
    expect(risen).toBeGreaterThan(fallen);
  });

  it("holds when the voice is steady", () => {
    expect(smoothLevel(0.4, 0.4, 100)).toBeCloseTo(0.4);
  });
});
