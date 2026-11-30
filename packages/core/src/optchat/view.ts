import type { NodeKey } from "./nodes.js";
import { childrenOf, nodeEnd, nodeFirst, parentOf } from "./nodes.js";

/** Lines are oldest first, contiguous and aligned, and cover messages [0, leafCount). */
export type ViewState = {
  readonly leafCount: number;
  readonly lines: readonly NodeKey[];
  /** A batch started and has not reached its low mark yet: the next call continues it. */
  readonly shrinking: boolean;
};

export const EMPTY_VIEW: ViewState = { leafCount: 0, lines: [], shrinking: false };

export function appendLeaf(view: ViewState): ViewState {
  return {
    leafCount: view.leafCount + 1,
    lines: [...view.lines, { level: 0, index: view.leafCount }],
    shrinking: view.shrinking,
  };
}

/**
 * How long ago the sibling pair ended, in units of its own line size: `(T - last) / 2^level`.
 * Either sibling names the pair. The age is measured from the pair's last message.
 */
export function mergeDue(pair: NodeKey, leafCount: number): number {
  const last = nodeEnd(parentOf(pair)) - 1;
  return (leafCount - last) / 2 ** pair.level;
}

/**
 * The lines that cover exactly messages [0, boundaryLeaf): a line that straddles the boundary is
 * opened into its children, and lines at or after it are dropped.
 */
export function cutView(view: Pick<ViewState, "lines">, boundaryLeaf: number): NodeKey[] {
  const lastLine = view.lines.at(-1);
  const covered = lastLine ? nodeEnd(lastLine) : 0;
  if (!Number.isSafeInteger(boundaryLeaf) || boundaryLeaf < 0 || boundaryLeaf > covered) {
    throw new RangeError(`Cannot cut a view of ${covered} messages at ${boundaryLeaf}`);
  }
  const cut: NodeKey[] = [];
  for (const line of view.lines) {
    if (nodeFirst(line) >= boundaryLeaf) break;
    pushWithin(line, boundaryLeaf, cut);
  }
  return cut;
}

function pushWithin(line: NodeKey, boundaryLeaf: number, into: NodeKey[]): void {
  const stack = [line];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (nodeFirst(node) >= boundaryLeaf) continue;
    const children = nodeEnd(node) <= boundaryLeaf ? undefined : childrenOf(node);
    if (!children) {
      into.push(node);
      continue;
    }
    stack.push(children[1], children[0]);
  }
}
