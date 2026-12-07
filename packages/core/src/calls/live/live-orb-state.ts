// Stub from ws1-foundation; owner replaces the body and keeps every signature.
export type LiveWork = "idle" | "working" | "awaiting";
export type LiveOrbState =
  | "connecting"
  | "speaking"
  | "awaiting"
  | "working"
  | "muted"
  | "listening";

/** Precedence: connecting, speaking, awaiting, working, muted, listening. */
export function liveOrbState(input: {
  phase: "connecting" | "live";
  assistantSpeaking: boolean;
  work: LiveWork;
  muted: boolean;
}): LiveOrbState {
  if (input.phase === "connecting") return "connecting";
  if (input.assistantSpeaking) return "speaking";
  if (input.work === "awaiting") return "awaiting";
  if (input.work === "working") return "working";
  return input.muted ? "muted" : "listening";
}
