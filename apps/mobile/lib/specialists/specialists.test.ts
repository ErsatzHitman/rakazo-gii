import type { Specialist, SpecialistStatus } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  specialistForCard,
  specialistIsActive,
  specialistRowLines,
  specialistStatusWord,
  specialistTone,
} from "./specialists";

vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));

const specialist = (overrides: Partial<Specialist> = {}): Specialist => ({
  runId: "run-1",
  cardMessageId: "card-1",
  name: "Researcher",
  task: "  Compare the vendors  ",
  status: "running",
  progress: "  Reading the second quote ",
  result: null,
  startedAt: "2026-01-01T10:00:00.000Z",
  endedAt: null,
  profileId: null,
  profileName: null,
  profileVersion: null,
  ...overrides,
});

describe("specialist status", () => {
  it.each<[SpecialistStatus, string, string, boolean]>([
    ["running", "Working", "working", true],
    ["waiting", "Needs you", "attention", true],
    ["completed", "Done", "done", false],
    ["failed", "Failed", "failed", false],
    ["stopped", "Stopped", "stopped", false],
  ])("names %s as %s and says whether it can still be stopped", (status, word, tone, active) => {
    expect(specialistStatusWord(status)).toBe(word);
    expect(specialistTone(status)).toBe(tone);
    expect(specialistIsActive(status)).toBe(active);
  });
});

describe("specialist rows", () => {
  it("shows what it is doing only while it works", () => {
    expect(specialistRowLines(specialist())).toEqual({
      task: "Compare the vendors",
      progress: "Reading the second quote",
    });
    expect(specialistRowLines(specialist({ status: "waiting" })).progress).toBe(
      "Reading the second quote",
    );
    expect(specialistRowLines(specialist({ status: "completed" })).progress).toBeNull();
    expect(specialistRowLines(specialist({ progress: "   " })).progress).toBeNull();
    expect(specialistRowLines(specialist({ progress: null })).progress).toBeNull();
  });

  it("finds the specialist a chat card stands for", () => {
    const list = [specialist(), specialist({ runId: "run-2", cardMessageId: "card-2" })];
    expect(specialistForCard(list, "card-2")?.runId).toBe("run-2");
    expect(specialistForCard(list, "card-9")).toBeUndefined();
    expect(specialistForCard(list, undefined)).toBeUndefined();
    expect(specialistForCard(undefined, "card-1")).toBeUndefined();
  });
});
