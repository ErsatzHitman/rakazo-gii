import { describe, expect, it } from "vitest";
import type { NodeKey } from "./nodes.js";
import { nodeId } from "./nodes.js";
import { leafReady, mergeReady, mergeUnlockedBy, ReadyQueue } from "./scheduling.js";

describe("scheduling", () => {
  it("starts a message's node once fewer than eight lines before it are unbuilt", () => {
    expect(leafReady(7)).toBe(true);
    expect(leafReady(8)).toBe(false);
    expect(leafReady(2, 2)).toBe(false);
  });

  it("starts a merge once both halves are built and it is not", () => {
    const built = new Set(["0:4", "0:5"]);
    const isBuilt = (key: NodeKey) => built.has(nodeId(key));
    expect(mergeReady({ level: 1, index: 2 }, isBuilt)).toBe(true);
    expect(mergeReady({ level: 1, index: 3 }, isBuilt)).toBe(false);
    expect(mergeReady({ level: 0, index: 4 }, isBuilt)).toBe(false);
    built.add("1:2");
    expect(mergeReady({ level: 1, index: 2 }, isBuilt)).toBe(false);
  });

  it("queues first in, first out and queues a node once", () => {
    const queue = new ReadyQueue();
    const a = { level: 0, index: 1 };
    const b = { level: 1, index: 0 };
    expect(queue.enqueue(a)).toBe(true);
    expect(queue.enqueue(b)).toBe(true);
    expect(queue.enqueue({ ...a })).toBe(false);
    expect(queue.size).toBe(2);
    expect(queue.delete(b)).toBe(true);
    expect(queue.has(b)).toBe(false);
    queue.enqueue(b);
    expect(queue.dequeue()).toEqual(a);
    expect(queue.dequeue()).toEqual(b);
    expect(queue.dequeue()).toBeUndefined();
  });

  it("builds every complete node of a chat from the queue alone, without scanning the tree", () => {
    const leaves = 37;
    const built = new Set<string>();
    const isBuilt = (key: NodeKey) => built.has(nodeId(key));
    const queue = new ReadyQueue();
    let completed = 0;
    for (let index = 0; index < leaves; index += 1) queue.enqueue({ level: 0, index });
    for (let node = queue.dequeue(); node; node = queue.dequeue()) {
      built.add(nodeId(node));
      completed += 1;
      const parent = mergeUnlockedBy(node, isBuilt);
      if (parent) queue.enqueue(parent);
    }
    expect(completed).toBe(37 + 18 + 9 + 4 + 2 + 1);
  });
});
