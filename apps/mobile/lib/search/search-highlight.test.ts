import { expect, it, vi } from "vitest";
import { searchMatchParts } from "./search-highlight";

vi.mock("react-native", () => ({ Text: () => null }));

it("marks each word of the query wherever it appears, ignoring case", () => {
  expect(searchMatchParts("Plan the launch, then Launch", "launch plan")).toEqual([
    { text: "Plan", match: true, start: 0 },
    { text: " the ", match: false, start: 4 },
    { text: "launch", match: true, start: 9 },
    { text: ", then ", match: false, start: 15 },
    { text: "Launch", match: true, start: 22 },
  ]);
});

it("reads the query as words, not a pattern, and skips single letters", () => {
  expect(searchMatchParts("Costs (a+b) rose", "(a+b) a")).toEqual([
    { text: "Costs ", match: false, start: 0 },
    { text: "(a+b)", match: true, start: 6 },
    { text: " rose", match: false, start: 11 },
  ]);
  expect(searchMatchParts("a line", "a")).toEqual([{ text: "a line", match: false, start: 0 }]);
});
