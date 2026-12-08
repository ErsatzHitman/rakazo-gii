import { describe, expect, it } from "vitest";
import type { MailTaskCheckResult, MailTaskExpectation, MailTaskKind } from "./mail-task-check.js";
import type { MailClaim } from "./mail-task-cross-check.js";
import { crossCheckMail, settles } from "./mail-task-cross-check.js";

const checked = (
  tasks: number,
  kinds: MailTaskKind[] = [],
  atLeast = false,
): MailTaskCheckResult => ({
  status: "checked",
  expectation: { tasks, atLeast, kinds } satisfies MailTaskExpectation,
});
const claim = (kinds: MailTaskKind[], recheck?: boolean): MailClaim => ({
  id: "m1",
  tasks: kinds.map((kind) => ({ what: `a ${kind}`, kind })),
  ...(recheck ? { recheck } : {}),
});

describe("crossCheckMail", () => {
  it.each([
    [
      "agreed on the exact count",
      claim(["meeting", "deadline"]),
      checked(2, ["meeting"]),
      "agreed",
    ],
    [
      "agreed when four or more is met",
      claim(["other", "other", "other", "other", "other"]),
      checked(4, [], true),
      "agreed",
    ],
    ["agreed on an email with no tasks", undefined, checked(0), "agreed"],
    ["extra when the model found more", claim(["other", "other", "other"]), checked(1), "extra"],
    ["missing when the model found fewer", claim(["meeting"]), checked(3), "missing"],
    [
      "missing when four or more is not met",
      claim(["other", "other"]),
      checked(4, [], true),
      "missing",
    ],
    [
      "missing when an expected kind is absent",
      claim(["other", "other"]),
      checked(2, ["deadline"]),
      "missing",
    ],
    ["missing when no claim exists", undefined, checked(1), "missing"],
    ["unresolved after a re-read", claim(["meeting"], true), checked(3), "unresolved"],
    [
      "unchecked when the check could not run",
      claim(["meeting"]),
      { status: "unchecked", reason: "failed" },
      "unchecked",
    ],
  ] as const)("%s", (_name, given, check, verdict) => {
    expect(crossCheckMail(given, check).verdict).toBe(verdict);
  });

  it("names the expected kinds the model did not claim", () => {
    expect(
      crossCheckMail(claim(["meeting"]), checked(2, ["meeting", "follow_up"])).missingKinds,
    ).toEqual(["follow_up"]);
  });

  it("holds only a missing verdict", () => {
    expect(
      (["agreed", "extra", "missing", "unresolved", "unchecked"] as const).filter(
        (verdict) => !settles(verdict),
      ),
    ).toEqual(["missing"]);
  });
});
