import type { LiveOrbState } from "@rakazo/core";

export const ORB_STATES = [
  "connecting",
  "listening",
  "speaking",
  "working",
  "awaiting",
  "muted",
] as const satisfies readonly LiveOrbState[];

export type OrbWeights = Record<LiveOrbState, number>;

export interface OrbFrame {
  /** How much of each state's layer shows, 0 to 1. They crossfade, so two can show at once. */
  weights: OrbWeights;
  /** Animation clock in seconds. Loud audio runs it faster, never past `MAX_ORB_SPEED`. */
  phase: number;
}

export const ORB_CROSSFADE_MS = 300;
export const MAX_ORB_SPEED = 1.3;
const LEVEL_ATTACK_MS = 80;
const LEVEL_RELEASE_MS = 300;
const SETTLED = 0.001;

/** A frame with only `target` showing, as the orb is drawn when it does not move. */
export function stillFrame(target: LiveOrbState): OrbFrame {
  const weights = Object.fromEntries(
    ORB_STATES.map((state) => [state, state === target ? 1 : 0]),
  ) as OrbWeights;
  return { weights, phase: 0 };
}

/** Rises quickly with the voice and falls away slowly, so the orb breathes instead of flickering. */
export function smoothLevel(previous: number, raw: number, dtMs: number): number {
  const wait = raw > previous ? LEVEL_ATTACK_MS : LEVEL_RELEASE_MS;
  return previous + (raw - previous) * (1 - Math.exp(-dtMs / wait));
}

export function orbSpeed(level: number): number {
  return Math.min(MAX_ORB_SPEED, 1 + 0.3 * Math.max(0, level));
}

/** Moves each weight toward its target along a 300 ms curve, which never overshoots. */
export function stepOrb(
  frame: OrbFrame,
  dtMs: number,
  target: LiveOrbState,
  level: number,
): OrbFrame {
  const follow = 1 - Math.exp(-dtMs / ORB_CROSSFADE_MS);
  const weights = { ...frame.weights };
  for (const state of ORB_STATES) {
    const goal = state === target ? 1 : 0;
    const next = weights[state] + (goal - weights[state]) * follow;
    weights[state] = Math.abs(goal - next) < SETTLED ? goal : next;
  }
  return { weights, phase: frame.phase + (dtMs / 1000) * orbSpeed(level) };
}
