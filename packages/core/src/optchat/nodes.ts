export type NodeKey = { readonly level: number; readonly index: number };

export function nodeCount(key: NodeKey): number {
  return 2 ** key.level;
}

export function nodeFirst(key: NodeKey): number {
  return key.index * 2 ** key.level;
}

/** Exclusive end: the first message after the node. */
export function nodeEnd(key: NodeKey): number {
  return (key.index + 1) * 2 ** key.level;
}

export function nodeLabel(key: NodeKey): string {
  return `${nodeFirst(key)}+${nodeCount(key)}`;
}

/** The node named `id+n`, or undefined unless `n` is a power of two and `id` a multiple of `n`. */
export function nodeFromLabel(id: number, n: number): NodeKey | undefined {
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(n) || id < 0 || n < 1) return undefined;
  const level = Math.round(Math.log2(n));
  if (2 ** level !== n || id % n !== 0) return undefined;
  return { level, index: id / n };
}

export function nodeId(key: NodeKey): string {
  return `${key.level}:${key.index}`;
}

export function sameNode(a: NodeKey, b: NodeKey): boolean {
  return a.level === b.level && a.index === b.index;
}

export function childrenOf(key: NodeKey): readonly [NodeKey, NodeKey] | undefined {
  if (key.level === 0) return undefined;
  return [
    { level: key.level - 1, index: key.index * 2 },
    { level: key.level - 1, index: key.index * 2 + 1 },
  ];
}

export function parentOf(key: NodeKey): NodeKey {
  return { level: key.level + 1, index: Math.floor(key.index / 2) };
}

export function siblingOf(key: NodeKey): NodeKey {
  return { level: key.level, index: key.index % 2 === 0 ? key.index + 1 : key.index - 1 };
}
