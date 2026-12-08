import type { MailTaskCheckResult, MailTaskExpectation, MailTaskKind } from "./mail-task-check.js";

export type ClaimedTask = { what: string; kind: MailTaskKind; due?: string; time?: string };
export type MailClaim = { id: string; tasks: ClaimedTask[]; recheck?: boolean };
export type MailTaskVerdict = "agreed" | "extra" | "missing" | "unresolved" | "unchecked";

/**
 * Compares what the model extracted with what the decision model expects. A shortfall the model
 * has already been asked to re-read is `unresolved`: it is recorded and flagged, not held again.
 */
export function crossCheckMail(
  claim: MailClaim | undefined,
  check: MailTaskCheckResult,
): { verdict: MailTaskVerdict; expected?: MailTaskExpectation; missingKinds: MailTaskKind[] } {
  if (check.status === "unchecked") return { verdict: "unchecked", missingKinds: [] };
  const expected = check.expectation;
  const claimed = claim?.tasks ?? [];
  const claimedKinds = new Set(claimed.map((task) => task.kind));
  const missingKinds = expected.kinds.filter((kind) => !claimedKinds.has(kind));
  const countMet =
    claimed.length === expected.tasks || (expected.atLeast && claimed.length >= expected.tasks);
  if (missingKinds.length === 0) {
    if (countMet) return { verdict: "agreed", expected, missingKinds };
    if (claimed.length > expected.tasks) return { verdict: "extra", expected, missingKinds };
  }
  return { verdict: claim?.recheck ? "unresolved" : "missing", expected, missingKinds };
}

/** Whether the message's tasks may be recorded now; `missing` waits for the model to re-read it. */
export function settles(verdict: MailTaskVerdict): boolean {
  return verdict !== "missing";
}
