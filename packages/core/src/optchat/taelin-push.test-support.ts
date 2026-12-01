import type { NodeKey } from "./nodes.js";
import { nodeFromLabel } from "./nodes.js";
import { mergeDue } from "./view.js";

export type PushStates = {
  keep: number;
  life: number;
  state: number;
  older: PushStates | null;
} | null;

/** Taelin's rollback push, as the OptChat spec gives it. */
export function taelinPush(newState: number, states: PushStates): NonNullable<PushStates> {
  if (states === null) {
    return { keep: 0, life: 0, state: newState, older: null };
  }
  const { keep, life, state, older } = states;
  if (keep === 0) {
    return { keep: 1, life, state, older };
  }
  if (life > 0) {
    return { keep: 0, life: 0, state: newState, older: { keep: 0, life: life - 1, state, older } };
  }
  return { keep: 0, life, state: newState, older: taelinPush(state, older) };
}

export function pushLength(states: PushStates): number {
  let length = 0;
  for (let entry = states; entry; entry = entry.older) length += 1;
  return length;
}

/** Each state starts a line that runs to the next newer state, and the newest runs to `leafCount`. */
export function pushStatesToLines(states: PushStates, leafCount: number): NodeKey[] {
  const starts: number[] = [];
  for (let entry = states; entry; entry = entry.older) starts.push(entry.state);
  starts.reverse();
  return starts.map((start, position) => {
    const end = starts[position + 1] ?? leafCount;
    const key = nodeFromLabel(start, end - start);
    if (!key) throw new Error(`Push state ${start}+${end - start} is not a tree node`);
    return key;
  });
}

export function lineIds(lines: readonly NodeKey[]): string {
  return lines.map((line) => `${line.level}:${line.index}`).join(" ");
}

/** The first message of the pair, the variant the spec says is wrong. */
export function firstMessageDue(pair: NodeKey, leafCount: number): number {
  const first = Math.floor(pair.index / 2) * 2 * 2 ** pair.level;
  return (leafCount - first) / 2 ** pair.level;
}

/** A plain O(lines squared) merge down to `budget` lines, by the given age, for comparison. */
export function naiveShrink(
  lines: readonly NodeKey[],
  leafCount: number,
  budget: number,
  dueOf: (pair: NodeKey, leafCount: number) => number = mergeDue,
): NodeKey[] {
  const view = [...lines];
  while (view.length > budget) {
    let best = -1;
    let bestDue = Number.NEGATIVE_INFINITY;
    for (let position = 0; position + 1 < view.length; position += 1) {
      const a = view[position];
      const b = view[position + 1];
      if (!a || !b) continue;
      if (a.level !== b.level || a.index % 2 !== 0 || b.index !== a.index + 1) continue;
      const due = dueOf(a, leafCount);
      if (due > bestDue) {
        best = position;
        bestDue = due;
      }
    }
    if (best < 0) break;
    const left = view[best];
    if (!left) break;
    view.splice(best, 2, { level: left.level + 1, index: left.index / 2 });
  }
  return view;
}
