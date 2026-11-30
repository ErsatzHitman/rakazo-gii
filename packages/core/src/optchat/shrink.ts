import type { NodeKey } from "./nodes.js";
import { nodeFirst, parentOf } from "./nodes.js";
import type { ViewState } from "./view.js";
import { mergeDue } from "./view.js";

export type ShrinkOptions = {
  readonly isBuilt: (key: NodeKey) => boolean;
  /** Rendered bytes of the key's line, `id+n|` head and newline included. */
  readonly lineBytes: (key: NodeKey) => number;
  /** A batch starts once the view passes this many bytes. */
  readonly high: number;
  /** A batch runs until the view is at most this many bytes. */
  readonly low: number;
};

export type ShrinkResult = {
  readonly view: ViewState;
  /** The parents a batch put in the view, oldest first. */
  readonly merged: NodeKey[];
};

type Entry = {
  readonly key: NodeKey;
  readonly bytes: number;
  readonly fromMerge: boolean;
  previous: Entry | undefined;
  next: Entry | undefined;
  alive: boolean;
};

type Candidate = { left: Entry; right: Entry; due: number; first: number };

/**
 * Merges the most due sibling pairs, oldest first among equals, until the view is at most `low`
 * bytes. A pair merges when its parent is built, or when both halves are still unbuilt, so a long
 * chat with no summaries yet can still shrink. When no pair is eligible the batch stays open and
 * the next call continues it.
 */
export function shrinkView(view: ViewState, options: ShrinkOptions): ShrinkResult {
  const { isBuilt, lineBytes, high, low } = options;
  const entries = view.lines.map(
    (key): Entry => ({
      key,
      bytes: lineBytes(key),
      fromMerge: false,
      previous: undefined,
      next: undefined,
      alive: true,
    }),
  );
  let bytes = entries.reduce((total, entry) => total + entry.bytes, 0);
  if (!view.shrinking && bytes <= high) return { view, merged: [] };
  if (bytes <= low) return { view: { ...view, shrinking: false }, merged: [] };

  entries.forEach((entry, position) => {
    entry.previous = entries[position - 1];
    entry.next = entries[position + 1];
  });
  let head = entries[0];
  const heap = new CandidateHeap();

  const consider = (left: Entry | undefined): void => {
    const right = left?.next;
    if (!left || !right) return;
    const a = left.key;
    const b = right.key;
    if (a.level !== b.level || a.index % 2 !== 0 || b.index !== a.index + 1) return;
    if (!isBuilt(parentOf(a)) && (isBuilt(a) || isBuilt(b))) return;
    heap.push({ left, right, due: mergeDue(a, view.leafCount), first: nodeFirst(a) });
  };
  for (const entry of entries) consider(entry);

  while (bytes > low) {
    const pair = heap.pop();
    if (!pair) break;
    const { left, right } = pair;
    if (!left.alive || !right.alive) continue;
    const parent = parentOf(left.key);
    const merged: Entry = {
      key: parent,
      bytes: lineBytes(parent),
      fromMerge: true,
      previous: left.previous,
      next: right.next,
      alive: true,
    };
    left.alive = false;
    right.alive = false;
    if (merged.previous) merged.previous.next = merged;
    else head = merged;
    if (merged.next) merged.next.previous = merged;
    bytes += merged.bytes - left.bytes - right.bytes;
    consider(merged.previous);
    consider(merged);
  }

  const lines: NodeKey[] = [];
  const merged: NodeKey[] = [];
  for (let entry = head; entry; entry = entry.next) {
    lines.push(entry.key);
    if (entry.fromMerge) merged.push(entry.key);
  }
  return { view: { leafCount: view.leafCount, lines, shrinking: bytes > low }, merged };
}

/** A binary heap that pops the most due pair, the oldest first among equals. */
class CandidateHeap {
  private readonly items: Candidate[] = [];

  push(item: Candidate): void {
    this.items.push(item);
    let child = this.items.length - 1;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (!this.ranksBefore(child, parent)) return;
      this.swap(child, parent);
      child = parent;
    }
  }

  pop(): Candidate | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (top === undefined || last === undefined) return undefined;
    if (this.items.length === 0) return top;
    this.items[0] = last;
    let parent = 0;
    for (;;) {
      let best = parent;
      for (const child of [parent * 2 + 1, parent * 2 + 2]) {
        if (child < this.items.length && this.ranksBefore(child, best)) best = child;
      }
      if (best === parent) return top;
      this.swap(best, parent);
      parent = best;
    }
  }

  private ranksBefore(first: number, second: number): boolean {
    const a = this.items[first];
    const b = this.items[second];
    if (!a || !b) return false;
    return a.due !== b.due ? a.due > b.due : a.first < b.first;
  }

  private swap(first: number, second: number): void {
    const a = this.items[first];
    const b = this.items[second];
    if (!a || !b) return;
    this.items[first] = b;
    this.items[second] = a;
  }
}
