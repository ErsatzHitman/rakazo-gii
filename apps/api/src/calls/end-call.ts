// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { Actor } from "@rakazo/contracts";
import type { RouterDeps } from "../router.js";

export interface CallTranscriptEntry {
  role: "user" | "bot";
  text: string;
  at: string;
}

export async function endCall(
  _deps: RouterDeps,
  _actor: Actor,
  _target: { botId: string; threadId: string },
  _input: {
    callId: string;
    durationSeconds?: number;
    transcript?: readonly CallTranscriptEntry[];
  },
): Promise<{ runId?: string }> {
  throw new Error("not implemented");
}
