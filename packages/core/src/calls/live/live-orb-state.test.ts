import { describe, expect, it } from "vitest";
import type { LiveOrbState, LiveWork } from "./live-orb-state.js";
import { liveOrbState } from "./live-orb-state.js";

const base = { phase: "live", assistantSpeaking: false, work: "idle", muted: false } as const;

describe("liveOrbState", () => {
  it.each<[string, Parameters<typeof liveOrbState>[0], LiveOrbState]>([
    [
      "connecting beats speaking",
      { ...base, phase: "connecting", assistantSpeaking: true },
      "connecting",
    ],
    [
      "connecting beats work and mute",
      { ...base, phase: "connecting", work: "awaiting", muted: true },
      "connecting",
    ],
    ["speaking beats awaiting", { ...base, assistantSpeaking: true, work: "awaiting" }, "speaking"],
    ["speaking beats muted", { ...base, assistantSpeaking: true, muted: true }, "speaking"],
    ["awaiting beats working", { ...base, work: "awaiting" }, "awaiting"],
    ["working beats muted", { ...base, work: "working", muted: true }, "working"],
    ["muted beats listening", { ...base, muted: true }, "muted"],
    ["listening when nothing else", base, "listening"],
  ])("%s", (_name, input, expected) => {
    expect(liveOrbState(input)).toBe(expected);
  });

  it("is one of the six states for every combination", () => {
    const states = new Set<LiveOrbState>();
    for (const phase of ["connecting", "live"] as const)
      for (const assistantSpeaking of [false, true])
        for (const work of ["idle", "working", "awaiting"] as LiveWork[])
          for (const muted of [false, true])
            states.add(liveOrbState({ phase, assistantSpeaking, work, muted }));
    expect([...states].sort()).toEqual(
      ["awaiting", "connecting", "listening", "muted", "speaking", "working"].sort(),
    );
  });
});
