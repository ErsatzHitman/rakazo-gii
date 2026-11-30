import type { NodeKey } from "@rakazo/core";
import { renderView } from "@rakazo/core";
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
  return {
    version: stored.version,
    leafCount: stored.view.leafCount,
    lines,
    viewBytes: stored.viewBytes,
    textOf,
    render: () => renderView(lines, textOf),
  };
}
