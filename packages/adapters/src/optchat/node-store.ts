import type { NodeKey } from "@rakazo/core";
import { nodeId, viewLineBytes } from "@rakazo/core";
import type { LogStore } from "./log-store.js";

/** What a pure view calculation asks of the nodes: is one built, its text, its rendered size. */
export type NodeProbe = {
  isBuilt(key: NodeKey): boolean;
  textOf(key: NodeKey): string | undefined;
  lineBytes(key: NodeKey): number;
};

/** A calculation that asks about nodes whose state stays unknown is not run forever. */
const MAX_SETTLE_ROUNDS = 64;

/**
 * The nodes one pass has seen, built or not. The view calculations are pure and synchronous, so
 * they cannot wait for a read: `settle` runs one, reads what it asked about that the pass did not
 * know, and runs it again until every answer it relied on is known.
 */
export class NodeStore {
  private readonly built = new Map<string, string>();
  private readonly unbuilt = new Set<string>();

  constructor(private readonly log: Pick<LogStore, "readNodes">) {}

  isBuilt(key: NodeKey): boolean {
    return this.built.has(nodeId(key));
  }

  textOf(key: NodeKey): string | undefined {
    return this.built.get(nodeId(key));
  }

  /** A node this pass stored. */
  record(key: NodeKey, content: string): void {
    const id = nodeId(key);
    this.built.set(id, content);
    this.unbuilt.delete(id);
  }

  async load(keys: readonly NodeKey[]): Promise<void> {
    const unknown = keys.filter((key) => !this.knows(key));
    if (!unknown.length) return;
    const found = await this.log.readNodes(unknown);
    for (const key of unknown) {
      const id = nodeId(key);
      const node = found.get(id);
      if (node) this.built.set(id, node.content);
      else this.unbuilt.add(id);
    }
  }

  async settle<T>(compute: (probe: NodeProbe) => T): Promise<T> {
    for (let round = 0; round < MAX_SETTLE_ROUNDS; round += 1) {
      const missing = new Map<string, NodeKey>();
      const known = (key: NodeKey) => {
        if (!this.knows(key)) missing.set(nodeId(key), key);
      };
      const result = compute({
        isBuilt: (key) => {
          known(key);
          return this.isBuilt(key);
        },
        textOf: (key) => {
          known(key);
          return this.textOf(key);
        },
        lineBytes: (key) => {
          known(key);
          return viewLineBytes(key, this.textOf(key));
        },
      });
      if (!missing.size) return result;
      await this.load([...missing.values()]);
    }
    throw new Error("The conversation log view did not settle");
  }

  private knows(key: NodeKey): boolean {
    const id = nodeId(key);
    return this.built.has(id) || this.unbuilt.has(id);
  }
}
