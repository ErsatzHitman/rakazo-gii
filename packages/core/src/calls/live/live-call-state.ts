// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import { isRunWorking } from "../../runs/run-state.js";
import type { CallThread } from "../call-session.js";
import { pendingCallSecretAsk } from "../call-session.js";
import type { LiveWork } from "./live-orb-state.js";

export interface LiveThreadState {
  work: LiveWork;
  secretPending: boolean;
  approvalPending: boolean;
}

export function liveThreadState(thread: CallThread | null): LiveThreadState {
  return {
    work: isRunWorking(thread?.run?.status) ? "working" : "idle",
    secretPending: pendingCallSecretAsk(thread),
    approvalPending: false,
  };
}
