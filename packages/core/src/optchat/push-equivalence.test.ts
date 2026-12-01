import { describe, expect, it } from "vitest";
import type { NodeKey } from "./nodes.js";
import { nodeLabel } from "./nodes.js";
import { shrinkView } from "./shrink.js";
import type { PushStates } from "./taelin-push.test-support.js";
import {
  firstMessageDue,
  lineIds,
  naiveShrink,
  pushLength,
  pushStatesToLines,
  taelinPush,
} from "./taelin-push.test-support.js";
import type { ViewState } from "./view.js";
import { appendLeaf, EMPTY_VIEW } from "./view.js";

const STEPS = 20_001;

function replay(
  onStep: (step: { states: PushStates; before: ViewState; after: ViewState }) => void,
) {
  let states: PushStates = null;
  let view = EMPTY_VIEW;
  for (let message = 0; message < STEPS; message += 1) {
    states = taelinPush(message, states);
    const before = appendLeaf(view);
    const budget = pushLength(states);
    view = shrinkView(before, {
      isBuilt: () => true,
      lineBytes: () => 1,
      high: budget,
      low: budget,
    }).view;
    onStep({ states, before, after: view });
  }
}

describe("OptMem merge order against Taelin's push", () => {
  it("reproduces push's view at every step with push's list length as the budget", () => {
    let mismatch: string | undefined;
    replay(({ states, after }) => {
      if (mismatch) return;
      const expected = pushStatesToLines(states, after.leafCount);
      if (lineIds(after.lines) !== lineIds(expected)) {
        mismatch = `T=${after.leafCount}: ${after.lines.map(nodeLabel)} vs ${expected.map(nodeLabel)}`;
      }
    });
    expect(mismatch).toBeUndefined();
  });

  it("diverges when a pair's age is measured from its first message", () => {
    const grown: NodeKey[] = [
      { level: 2, index: 0 },
      { level: 2, index: 1 },
      { level: 0, index: 8 },
      { level: 0, index: 9 },
    ];
    expect(naiveShrink(grown, 10, 3).map(nodeLabel)).toEqual(["0+4", "4+4", "8+2"]);
    expect(naiveShrink(grown, 10, 3, firstMessageDue).map(nodeLabel)).toEqual([
      "0+8",
      "8+1",
      "9+1",
    ]);

    let matches = 0;
    let states: PushStates = null;
    let lines: NodeKey[] = [];
    for (let message = 0; message < STEPS; message += 1) {
      states = taelinPush(message, states);
      const expected = pushStatesToLines(states, message + 1);
      lines = naiveShrink(
        [...lines, { level: 0, index: message }],
        message + 1,
        expected.length,
        firstMessageDue,
      );
      if (lineIds(lines) === lineIds(expected)) matches += 1;
    }
    expect(matches).toBe(481);
  });
});
