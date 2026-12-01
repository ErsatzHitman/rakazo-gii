import { OPTCHAT_LIMITS } from "./limits.js";
import type { NodeKey } from "./nodes.js";
import { childrenOf, nodeId, parentOf, siblingOf } from "./nodes.js";

/** A message's node can start once fewer than the limit of lines before it are unbuilt. */
export function leafReady(
  unbuiltBefore: number,
  limit: number = OPTCHAT_LIMITS.unbuiltLinesBeforeLeafStart,
): boolean {
  return unbuiltBefore < limit;
}

/** A merge can start once both halves are built and it is not. */
export function mergeReady(parent: NodeKey, isBuilt: (key: NodeKey) => boolean): boolean {
  const children = childrenOf(parent);
  return children !== undefined && !isBuilt(parent) && children.every((child) => isBuilt(child));
}

/** The merge a just-built node completes, when its sibling is built too. */
export function mergeUnlockedBy(
  built: NodeKey,
  isBuilt: (key: NodeKey) => boolean,
): NodeKey | undefined {
  const parent = parentOf(built);
  return isBuilt(siblingOf(built)) && !isBuilt(parent) ? parent : undefined;
}

/** First in, first out, and a node queued twice is queued once. */
export class ReadyQueue {
  private readonly queued = new Map<string, NodeKey>();

  get size(): number {
    return this.queued.size;
  }

  has(key: NodeKey): boolean {
    return this.queued.has(nodeId(key));
  }

  /** False when the node was already queued. */
  enqueue(key: NodeKey): boolean {
    const id = nodeId(key);
    if (this.queued.has(id)) return false;
    this.queued.set(id, key);
    return true;
  }

  dequeue(): NodeKey | undefined {
    const oldest = this.queued.entries().next();
    if (oldest.done) return undefined;
    const [id, key] = oldest.value;
    this.queued.delete(id);
    return key;
  }

  delete(key: NodeKey): boolean {
    return this.queued.delete(nodeId(key));
  }
}
