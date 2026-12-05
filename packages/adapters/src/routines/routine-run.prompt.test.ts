import { describe, expect, it } from "vitest";
import { routineRunInstruction } from "./routine-run.prompt.js";

describe("routineRunInstruction", () => {
  it("adds a note about recording only when the run can record notes", () => {
    const plain = routineRunInstruction("Morning", false);
    expect(routineRunInstruction("Morning", false, false, false)).toBe(plain);
    expect(routineRunInstruction("Morning", false, false, true)).toContain(plain);
    expect(routineRunInstruction("Morning", false, false, true)).not.toBe(plain);
  });
});
