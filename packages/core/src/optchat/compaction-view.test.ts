import { describe, expect, it } from "vitest";
import type { CompactionViewState } from "./compaction-view.js";
import { compactionContextFor, syncCompactionView } from "./compaction-view.js";
import type { NodeKey } from "./nodes.js";
import { nodeEnd, nodeFirst } from "./nodes.js";
import { shrinkView } from "./shrink.js";
import { viewLineBytes } from "./text.js";
import type { ViewState } from "./view.js";
import { appendLeaf, EMPTY_VIEW } from "./view.js";

const SMALL = {
  chat: { high: 6000, low: 3000 },
  compaction: { compactionViewHighBytes: 1200, compactionViewLowBytes: 600 },
};

/** Messages before `builtLeaves` are summarized, and a node is built once all its messages are. */
function simulate(leaves: number, unbuiltTail: number, onStep: (step: Step) => void): void {
  let chat: ViewState = EMPTY_VIEW;
  let compaction: CompactionViewState | undefined;
  for (let message = 0; message < leaves; message += 1) {
    chat = appendLeaf(chat);
    const builtLeaves = Math.max(0, chat.leafCount - unbuiltTail);
    const isBuilt = (key: NodeKey) => nodeEnd(key) <= builtLeaves;
    const lineBytes = (key: NodeKey) =>
      viewLineBytes(
        key,
        isBuilt(key) ? "x".repeat(40 + ((key.index * 7 + key.level) % 60)) : undefined,
      );
    const shrunk = shrinkView(chat, { isBuilt, lineBytes, ...SMALL.chat });
    chat = shrunk.view;
    const sync = syncCompactionView(compaction, chat, {
      isBuilt,
      lineBytes,
      chatMerged: shrunk.merged.length > 0,
      limits: SMALL.compaction,
    });
    compaction = sync.view;
    onStep({ chat, compaction, isBuilt, lineBytes, rebuilt: sync.rebuilt });
  }
}

type Step = {
  chat: ViewState;
  compaction: CompactionViewState;
  isBuilt: (key: NodeKey) => boolean;
  lineBytes: (key: NodeKey) => number;
  rebuilt: boolean;
};

describe("compaction view", () => {
  it("stays within its high mark, covers the chat, and is rebuilt only when the chat merges", () => {
    let rebuilds = 0;
    let chatMerges = 0;
    let previousChat: ViewState | undefined;
    simulate(1500, 6, ({ chat, compaction, lineBytes, rebuilt }) => {
      expect(compaction.leafCount).toBe(chat.leafCount);
      let next = 0;
      for (const line of compaction.lines) {
        expect(nodeFirst(line)).toBe(next);
        next = nodeEnd(line);
      }
      expect(next).toBe(chat.leafCount);
      const bytes = compaction.lines.reduce((sum, line) => sum + lineBytes(line), 0);
      if (!compaction.shrinking) {
        expect(bytes).toBeLessThanOrEqual(SMALL.compaction.compactionViewHighBytes);
      }
      if (rebuilt) rebuilds += 1;
      if (previousChat && chat.lines.length < previousChat.lines.length + 1) chatMerges += 1;
      previousChat = chat;
    });
    expect(chatMerges).toBeGreaterThan(0);
    expect(rebuilds).toBeGreaterThan(1);
    expect(rebuilds).toBeLessThanOrEqual(chatMerges + 1);
  });

  it("starts as the chat view merged down to its low mark", () => {
    let chat: ViewState = EMPTY_VIEW;
    for (let message = 0; message < 200; message += 1) chat = appendLeaf(chat);
    const lineBytes = () => 10;
    const { view, rebuilt } = syncCompactionView(undefined, chat, {
      isBuilt: () => true,
      lineBytes,
      chatMerged: false,
      limits: SMALL.compaction,
    });
    expect(rebuilt).toBe(true);
    expect(view.lines.length * 10).toBeLessThanOrEqual(SMALL.compaction.compactionViewLowBytes);
  });

  it("gives a compaction only built lines, ending at its node", () => {
    const targetsChecked: string[] = [];
    simulate(600, 6, ({ chat, compaction, isBuilt }) => {
      const leaf = { level: 0, index: Math.max(0, chat.leafCount - 3) };
      const merge = { level: 2, index: Math.floor((chat.leafCount - 1) / 4) };
      for (const target of [leaf, merge]) {
        if (nodeFirst(target) >= compaction.leafCount) continue;
        const context = compactionContextFor(compaction, target, {
          isBuilt,
          isDeferred: () => false,
        });
        const boundary = Math.min(
          compaction.leafCount,
          target.level === 0 ? nodeFirst(target) : nodeEnd(target),
        );
        let next = 0;
        for (const line of context) {
          expect(isBuilt(line)).toBe(true);
          expect(nodeFirst(line)).toBe(next);
          next = nodeEnd(line);
        }
        expect(next).toBeLessThanOrEqual(boundary);
        targetsChecked.push(`${target.level}`);
      }
    });
    expect(targetsChecked.length).toBeGreaterThan(100);
  });

  it("reads every line before a message and stops at the first unbuilt one", () => {
    const view: CompactionViewState = {
      leafCount: 10,
      lines: [
        { level: 3, index: 0 },
        { level: 0, index: 8 },
        { level: 0, index: 9 },
      ],
      shrinking: false,
    };
    const probe = (isBuilt: (key: NodeKey) => boolean) => ({ isBuilt, isDeferred: () => false });
    const isBuilt = (key: NodeKey) => key.level === 3 || key.index === 8;
    expect(compactionContextFor(view, { level: 0, index: 9 }, probe(isBuilt))).toEqual([
      { level: 3, index: 0 },
      { level: 0, index: 8 },
    ]);
    expect(
      compactionContextFor(
        view,
        { level: 0, index: 9 },
        probe((key) => key.level === 3),
      ),
    ).toEqual([{ level: 3, index: 0 }]);
    expect(
      compactionContextFor(
        view,
        { level: 1, index: 4 },
        probe(() => true),
      ),
    ).toEqual(view.lines);
    expect(
      compactionContextFor(
        view,
        { level: 1, index: 2 },
        probe(() => true),
      ).map(nodeEnd),
    ).toEqual([4, 6]);
  });

  it("skips a deferred line and keeps the built lines on both sides of it", () => {
    const view: CompactionViewState = {
      leafCount: 7,
      lines: [
        { level: 2, index: 0 },
        { level: 0, index: 4 },
        { level: 0, index: 5 },
        { level: 0, index: 6 },
      ],
      shrinking: false,
    };
    const target = { level: 0, index: 6 };
    const isDeferred = (key: NodeKey) => key.level === 0 && key.index === 4;
    expect(
      compactionContextFor(view, target, {
        isBuilt: (key) => key.index !== 4 && key.index !== 6,
        isDeferred,
      }),
    ).toEqual([
      { level: 2, index: 0 },
      { level: 0, index: 5 },
    ]);
    expect(
      compactionContextFor(view, target, {
        isBuilt: (key) => key.level === 2,
        isDeferred,
      }),
    ).toEqual([{ level: 2, index: 0 }]);
  });
});
