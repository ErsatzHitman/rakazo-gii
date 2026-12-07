// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { NarrationKind } from "@rakazo/contracts";
import type { LiveThreadSnapshot } from "../../threads/thread-snapshot-events.js";

export interface VoiceUpdate {
  key: string;
  kind: NarrationKind;
  text: string;
  runId?: string;
  /** Eligible for task.say via the queue; every update is also sent silently. */
  speak: boolean;
}

export interface VoiceUpdateLedger {
  has(key: string): boolean;
  add(key: string): void;
}

export function createVoiceUpdateLedger(): VoiceUpdateLedger {
  const keys = new Set<string>();
  return { has: (key) => keys.has(key), add: (key) => void keys.add(key) };
}

/** Level-triggered from the reduced snapshots; idempotent per ledger key. Approval, secret and takeover asks become kind "screen" with no ask text. */
export function voiceUpdates(
  _prev: LiveThreadSnapshot | null,
  _next: LiveThreadSnapshot,
  _options: { callId: string; sinceSeq: number; ledger: VoiceUpdateLedger },
): VoiceUpdate[] {
  return [];
}
