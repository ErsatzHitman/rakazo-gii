import { isRunWorking, WAITING_ON_USER_RUN_STATUSES } from "../../runs/run-state.js";
import type { CallThread } from "../call-session.js";
import { callTurn, pendingCallSecretAsk } from "../call-session.js";
import type { LiveWork } from "./live-orb-state.js";

export interface LiveThreadState {
  work: LiveWork;
  secretPending: boolean;
  approvalPending: boolean;
}

const waitingOnUser = new Set<string>(WAITING_ON_USER_RUN_STATUSES);

/** What the call's thread asks of the call: the orb's work state and what must stay off the mic. */
export function liveThreadState(thread: CallThread | null): LiveThreadState {
  const runs = thread?.activeRuns ?? (thread?.run ? [thread.run] : []);
  let work: LiveWork = "idle";
  if (runs.some((run) => waitingOnUser.has(run.status))) work = "awaiting";
  else if (runs.some((run) => isRunWorking(run.status))) work = "working";
  return {
    work,
    secretPending: pendingCallSecretAsk(thread),
    approvalPending: callTurn(thread, "").kind === "approve_on_screen",
  };
}
