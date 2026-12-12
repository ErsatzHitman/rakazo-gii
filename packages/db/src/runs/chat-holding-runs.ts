import {
  ASSIGNED_RESULT_NONCE_PREFIX,
  HELPER_RESULT_TRIGGER,
  isAssignedDispatch,
  isAssignedResultRun,
} from "@rakazo/core";
import type { Prisma } from "../database/client.js";

/**
 * A routine that runs alongside its chat is its own run: it never makes a message, a follow-up
 * turn or a routine that runs in the chat wait for it. An assigned dispatch and report stay independent
 * even if the routine changes or disappears after the occurrence was created.
 */
export const HOLDS_CHAT: Prisma.RunWhereInput = {
  NOT: [
    { trigger: "routine", routine: { is: { inChat: false } } },
    { trigger: { in: ["routine", "webhook"] }, specialistProfileId: { not: null } },
    {
      trigger: HELPER_RESULT_TRIGGER,
      clientNonce: { not: null, startsWith: ASSIGNED_RESULT_NONCE_PREFIX },
    },
  ],
};

/** The same rule for a run already read with its routine's `inChat`. */
export function runHoldsChat(run: {
  trigger: string | null;
  clientNonce: string | null;
  specialistProfileId: string | null;
  routine?: { inChat: boolean } | null;
}): boolean {
  if (run.trigger === HELPER_RESULT_TRIGGER && isAssignedResultRun(run)) return false;
  if (isAssignedDispatch(run)) return false;
  return !(run.trigger === "routine" && run.routine && !run.routine.inChat);
}
