import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { NodeKey } from "./nodes.js";
import {
  childrenOf,
  nodeEnd,
  nodeFirst,
  nodeFromLabel,
  nodeId,
  nodeLabel,
  parentOf,
  sameNode,
  siblingOf,
} from "./nodes.js";
import { shrinkView } from "./shrink.js";
import { renderViewLines, viewLineBytes } from "./text.js";
import type { ViewState } from "./view.js";
import { appendLeaf, cutView, EMPTY_VIEW, mergeDue } from "./view.js";

function hash(seed: number, key: NodeKey): number {
  let value = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(key.level + 1, 0xc2b2ae35);
  value = Math.imul(value ^ key.index, 0x27d4eb2f);
  return (value ^ (value >>> 15)) >>> 0;
}

/** A line is 10 to 69 bytes, whatever its rendered text. */
const sizeOf = (seed: number) => (key: NodeKey) => 10 + (hash(seed + 1, key) % 60);

function grow(leaves: number): ViewState {
  let view: ViewState = EMPTY_VIEW;
  for (let message = 0; message < leaves; message += 1) view = appendLeaf(view);
  return view;
}

function expectCovers(lines: readonly NodeKey[], leafCount: number): void {
  let next = 0;
  for (const line of lines) {
    expect(Number.isInteger(line.index) && line.index >= 0 && line.level >= 0).toBe(true);
    expect(nodeFirst(line)).toBe(next);
    next = nodeEnd(line);
  }
  expect(next).toBe(leafCount);
}

describe("node math", () => {
  it("names a node id+n and finds it again", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), fc.nat({ max: 1_000_000 }), (level, index) => {
        const key = { level, index };
        expect(nodeFromLabel(nodeFirst(key), 2 ** level)).toEqual(key);
        expect(nodeLabel(key)).toBe(`${nodeFirst(key)}+${2 ** level}`);
        expect(parentOf(siblingOf(key))).toEqual(parentOf(key));
        expect(sameNode(siblingOf(siblingOf(key)), key)).toBe(true);
        expect(childrenOf(parentOf(key))?.some((child) => sameNode(child, key))).toBe(true);
        expect(nodeId(key)).toBe(`${level}:${index}`);
      }),
    );
    expect(nodeLabel({ level: 3, index: 5 })).toBe("40+8");
    expect(childrenOf({ level: 0, index: 4 })).toBeUndefined();
  });

  it.each([
    [8, 3],
    [40, 6],
    [40, 0],
    [40, -8],
    [-8, 8],
    [7, 8],
    [0.5, 1],
    [4, 2.5],
    [4, Number.NaN],
    [2 ** 53, 2],
  ])("refuses the label %d+%d", (id, n) => {
    expect(nodeFromLabel(id, n)).toBeUndefined();
  });

  it("accepts a message and a root-sized node", () => {
    expect(nodeFromLabel(9, 1)).toEqual({ level: 0, index: 9 });
    expect(nodeFromLabel(0, 1024)).toEqual({ level: 10, index: 0 });
  });
});

describe("view", () => {
  it("measures a pair's age from its last message in units of its own size", () => {
    expect(mergeDue({ level: 0, index: 8 }, 10)).toBe(1);
    expect(mergeDue({ level: 2, index: 1 }, 10)).toBe(0.75);
    expect(mergeDue({ level: 2, index: 0 }, 10)).toBe(0.75);
  });

  const operations = fc.array(
    fc.oneof(
      { weight: 5, arbitrary: fc.constant("append" as const) },
      { weight: 1, arbitrary: fc.constant("shrink" as const) },
    ),
    { maxLength: 400 },
  );

  it("always covers every message once, aligned and oldest first", () => {
    fc.assert(
      fc.property(
        operations,
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 1000 }),
        (steps, builtPercent, seed) => {
          let view = EMPTY_VIEW;
          for (const step of steps) {
            view =
              step === "append"
                ? appendLeaf(view)
                : shrinkView(view, {
                    isBuilt: (key) => hash(seed, key) % 100 < builtPercent,
                    lineBytes: sizeOf(seed),
                    high: 300,
                    low: 200,
                  }).view;
            expectCovers(view.lines, view.leafCount);
          }
        },
      ),
    );
  });

  it("only appends a line when nothing shrinks", () => {
    const text = (key: NodeKey) => `text ${nodeId(key)}`;
    let view = EMPTY_VIEW;
    let previous = "";
    for (let message = 0; message < 50; message += 1) {
      view = appendLeaf(view);
      const rendered = renderViewLines(view.lines, text);
      expect(rendered.startsWith(previous)).toBe(true);
      previous = rendered;
    }
    expect(view.lines).toHaveLength(50);
  });

  it("shrinks to the low mark when everything is built, and only past the high mark", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1500 }),
        fc.integer({ min: 0, max: 1000 }),
        (leaves, seed) => {
          const view = grow(leaves);
          const lineBytes = sizeOf(seed);
          const options = { isBuilt: () => true, lineBytes, high: 1500, low: 700 };
          const total = view.lines.reduce((sum, line) => sum + lineBytes(line), 0);
          const result = shrinkView(view, options);
          if (total <= options.high) {
            expect(result.view).toBe(view);
            expect(result.merged).toEqual([]);
            return;
          }
          const bytes = result.view.lines.reduce((sum, line) => sum + lineBytes(line), 0);
          expect(bytes).toBeLessThanOrEqual(options.low);
          expect(result.view.shrinking).toBe(false);
          expectCovers(result.view.lines, leaves);
          for (const parent of result.merged) {
            expect(result.view.lines.some((line) => sameNode(line, parent))).toBe(true);
          }
        },
      ),
    );
  });

  it("merges only a pair whose parent is built or whose halves are both unbuilt", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 300 }),
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 1000 }),
        (leaves, builtPercent, seed) => {
          const view = grow(leaves);
          const isBuilt = (key: NodeKey) => hash(seed, key) % 100 < builtPercent;
          const result = shrinkView(
            { ...view, shrinking: true },
            { isBuilt, lineBytes: () => 1, high: 0, low: 0 },
          );
          const original = new Set(view.lines.map(nodeId));
          const check = (node: NodeKey): void => {
            if (original.has(nodeId(node))) return;
            const children = childrenOf(node);
            if (!children) throw new Error("a leaf cannot be merged");
            expect(isBuilt(node) || !children.some((child) => isBuilt(child))).toBe(true);
            for (const child of children) check(child);
          };
          for (const line of result.view.lines) check(line);
          expectCovers(result.view.lines, leaves);
        },
      ),
    );
  });

  it("keeps a batch open until it reaches the low mark, then closes it", () => {
    const view = grow(8);
    const builtLeaves = new Set([0, 1, 2, 3]);
    const isBuilt = (key: NodeKey) => key.level === 0 && builtLeaves.has(key.index);

    const stuck = shrinkView(view, { isBuilt, lineBytes: () => 1, high: 5, low: 1 });
    expect(stuck.view.shrinking).toBe(true);
    expect(stuck.view.lines.length).toBeGreaterThan(1);

    const finished = shrinkView(stuck.view, {
      isBuilt: () => true,
      lineBytes: () => 1,
      high: 5,
      low: 1,
    });
    expect(finished.view.lines).toEqual([{ level: 3, index: 0 }]);
    expect(finished.view.shrinking).toBe(false);
  });

  it("merges a view of sixteen thousand lines in one call", () => {
    const result = shrinkView(grow(16_384), {
      isBuilt: () => true,
      lineBytes: () => 1,
      high: 100,
      low: 1,
    });
    expect(result.view.lines).toEqual([{ level: 14, index: 0 }]);
  });

  it("cuts a view to the lines that cover exactly the messages before a boundary", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (leaves, seed, where) => {
          const view = shrinkView(
            { ...grow(leaves), shrinking: true },
            { isBuilt: () => true, lineBytes: sizeOf(seed), high: 0, low: 90 },
          ).view;
          const boundary = Math.floor(where * leaves);
          const cut = cutView(view, boundary);
          expectCovers(cut, boundary);
          for (const line of cut) {
            expect(
              view.lines.some(
                (original) =>
                  nodeFirst(original) <= nodeFirst(line) && nodeEnd(original) >= nodeEnd(line),
              ),
            ).toBe(true);
          }
        },
      ),
    );
  });

  it("opens only the line that straddles the boundary", () => {
    const view: ViewState = {
      leafCount: 12,
      lines: [
        { level: 3, index: 0 },
        { level: 2, index: 2 },
      ],
      shrinking: false,
    };
    expect(cutView(view, 8).map(nodeLabel)).toEqual(["0+8"]);
    expect(cutView(view, 6).map(nodeLabel)).toEqual(["0+4", "4+2"]);
    expect(cutView(view, 0)).toEqual([]);
    expect(cutView(view, 12).map(nodeLabel)).toEqual(["0+8", "8+4"]);
    expect(() => cutView(view, 13)).toThrow(RangeError);
  });

  it("measures a line as it renders", () => {
    expect(viewLineBytes({ level: 0, index: 3 }, "é\nx")).toBe(Buffer.byteLength("3+1|é x\n"));
  });
});
