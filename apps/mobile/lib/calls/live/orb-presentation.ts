import type { LiveOrbState } from "@rakazo/core";

export type OrbPresentation = {
  /** Opacity of the outer ring. */
  ringOpacity: number;
  /** Scale of the core when it is not pulsing. */
  coreScale: number;
  /** Seconds for one turn of the orbiting arc; 0 when it does not move. */
  spin: number;
  /** Which level drives the animation speed. */
  level: "none" | "out" | "mic";
  /** Milliseconds to crossfade into this state. */
  crossfadeMs: number;
};

export const ORB_CROSSFADE_MS = 300;
export const ORB_LEVEL_ATTACK_MS = 80;
export const ORB_LEVEL_RELEASE_MS = 300;
export const ORB_LEVEL_CAP = 1.3;

const STATES: Record<LiveOrbState, Omit<OrbPresentation, "crossfadeMs">> = {
  connecting: { ringOpacity: 0.5, coreScale: 0.6, spin: 0, level: "none" },
  speaking: { ringOpacity: 0.9, coreScale: 1, spin: 0, level: "out" },
  awaiting: { ringOpacity: 1, coreScale: 0.8, spin: 0, level: "none" },
  working: { ringOpacity: 0.8, coreScale: 0.8, spin: 1.6, level: "none" },
  muted: { ringOpacity: 0.25, coreScale: 0.7, spin: 0, level: "none" },
  listening: { ringOpacity: 0.6, coreScale: 0.85, spin: 0, level: "mic" },
};

/** How each orb state looks. Reduced motion shows one still frame with no crossfade. */
export function orbPresentation(state: LiveOrbState, reducedMotion: boolean): OrbPresentation {
  const base = STATES[state];
  if (!reducedMotion) return { ...base, crossfadeMs: ORB_CROSSFADE_MS };
  return { ...base, spin: 0, level: "none", crossfadeMs: 0 };
}

/** The speed multiplier a level gives: 1 at rest, at most the cap. */
export function levelSpeed(level: number): number {
  "worklet";
  const clamped = Math.max(0, Math.min(1, level));
  return Math.min(ORB_LEVEL_CAP, 1 + clamped * (ORB_LEVEL_CAP - 1));
}

/** Moves `current` toward `target`: quickly when the level rises, slowly when it falls. */
export function smoothSpeed(current: number, target: number, elapsedMs: number): number {
  "worklet";
  const window = target > current ? ORB_LEVEL_ATTACK_MS : ORB_LEVEL_RELEASE_MS;
  return current + (target - current) * Math.min(1, Math.max(0, elapsedMs) / window);
}
