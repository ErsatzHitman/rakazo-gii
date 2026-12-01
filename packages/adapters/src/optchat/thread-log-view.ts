import type { NodeKey } from "@rakazo/core";
import { cutView, nodeId, renderView } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { loadLogView, logNodeKey, readLogNodes } from "@rakazo/db";

export interface ThreadLogView {
  /** Changes with every save of the view. */
  version: number;
  /** How many log messages the lines cover. */
  leafCount: number;
  /** The lines, oldest first: each covers a range of messages and tells it as `id+n`. */
  lines: NodeKey[];
  viewBytes: number;
  /** The text of a built node among the lines; a node not built yet reads as undefined. */
  textOf(key: NodeKey): string | undefined;
  /** The `<chat>` block of the whole view, a node not built yet as its placeholder. */
  render(): string;
  /**
   * The `<chat>` block of what the view told after its first `boundaryLeaf` messages: a line that
   * reaches past them is opened into the lines it was made of. A boundary beyond the view is its end.
   */
  renderBefore(boundaryLeaf: number): Promise<{ text: string; lines: number }>;
}

/** Keys per lookup: a query names each node, so a long view is read in parts. */
const READ_CHUNK = 400;

/** The persisted view of a thread's conversation with the text of its lines, or null before any. */
export async function loadThreadLogView(
  client: PrismaClient | Prisma.TransactionClient,
  threadId: string,
): Promise<ThreadLogView | null> {
  const stored = await loadLogView(client, threadId);
  if (!stored) return null;
  const lines = stored.view.lines.map(([level, index]): NodeKey => ({ level, index }));
  const text = new Map<string, string>();
  for (let from = 0; from < lines.length; from += READ_CHUNK) {
    const nodes = await readLogNodes(client, threadId, lines.slice(from, from + READ_CHUNK));
    for (const [id, node] of nodes) text.set(id, node.content);
  }
  const textOf = (key: NodeKey) => text.get(logNodeKey(key));
  const renderBefore = async (boundaryLeaf: number) => {
    const cut = cutView({ lines }, Math.min(Math.max(0, boundaryLeaf), stored.view.leafCount));
    const opened = cut.filter((key) => !text.has(nodeId(key)));
    for (let from = 0; from < opened.length; from += READ_CHUNK) {
      const nodes = await readLogNodes(client, threadId, opened.slice(from, from + READ_CHUNK));
      for (const [id, node] of nodes) text.set(id, node.content);
    }
    return { text: renderView(cut, textOf), lines: cut.length };
  };
  return {
    version: stored.version,
    leafCount: stored.view.leafCount,
    lines,
    viewBytes: stored.viewBytes,
    textOf,
    render: () => renderView(lines, textOf),
    renderBefore,
  };
}
