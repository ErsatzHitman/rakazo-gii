import type { MessageBlock } from "@rakazo/contracts";
import type { NodeKey } from "@rakazo/core";
import {
  childrenOf,
  nodeEnd,
  nodeFromLabel,
  nodeId,
  renderViewLines,
  sliceWellFormed,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { readLogNodes, storedMessageBlocks } from "@rakazo/db";
import { localDateTime } from "../runs/assembly/current-time.prompt.js";
import type { LogMessage } from "./leaf-text.js";
import { leafSource } from "./leaf-text.js";
import {
  DATE_NO_MESSAGE,
  ZOOM_BAD_LINE,
  ZOOM_NEEDS_ONE_TARGET,
  ZOOM_NO_SPECIALIST,
  ZOOM_PAGE_PAST_THE_END,
  ZOOM_PAST_THE_END,
} from "./zoom.prompt.js";

/** Characters of a message or chat per result: the tool result limit leaves room for the JSON around them. */
export const ZOOM_PAGE_CHARS = 6_000;

export type LogLeaf = { index: number; seq: number; createdAt: Date; message: LogMessage };

/** What zoom and date read of one conversation's log. */
export interface ThreadLogReader {
  /** How many messages the log has. */
  leafCount(): Promise<number>;
  leaf(index: number): Promise<LogLeaf | undefined>;
  /** The built nodes among `keys`, by `nodeId`. */
  nodeTexts(keys: readonly NodeKey[]): Promise<ReadonlyMap<string, string>>;
  /**
   * The messages of the chat of the specialist named `name`, the most recent one that worked in
   * this conversation, oldest first; undefined when none did. A specialist whose card comes at or
   * after `beforeSeq` is not in the conversation yet.
   */
  specialistChat(name: string, beforeSeq: number | undefined): Promise<LogMessage[] | undefined>;
}

/** What one run may read: its own conversation's log, as far as it was told. */
export type ZoomScope = {
  /** Messages from this one on are not readable: a specialist reads its parent only up to its card. */
  leafLimit?: number;
  /** The same limit as the sequence number of the first message left out. */
  seqLimit?: number;
  /** Whether the tool calls of a reply show: the same rule as replaying a reply's tool history. */
  toolCalls: boolean;
  secrets?: readonly string[];
};

export type ZoomInput = { id?: number; n?: number; page?: number; agent?: string };

export type ZoomResult =
  | { error: string }
  | {
      result: Record<string, unknown>;
      /** Files the message carries, which the run may now read. */
      files?: Array<Extract<MessageBlock, { kind: "file" | "image" }>>;
    };

function pageOf(text: string, page: number): { text: string; page: number; pages: number } | null {
  const pages = Math.max(1, Math.ceil(text.length / ZOOM_PAGE_CHARS));
  if (page >= pages) return null;
  // Consecutive pages cut at the same place, so a pair of surrogates is never split between them.
  const cut = (at: number) => sliceWellFormed(text, at).length;
  return {
    text: text.slice(cut(page * ZOOM_PAGE_CHARS), cut((page + 1) * ZOOM_PAGE_CHARS)),
    page,
    pages,
  };
}

function readable(message: LogMessage, scope: ZoomScope): LogMessage {
  return scope.toolCalls ? message : { ...message, toolHistory: null };
}

function wholeText(message: LogMessage, scope: ZoomScope): string {
  return (
    leafSource(readable(message, scope), scope.secrets ? { secrets: scope.secrets } : {})?.text ??
    ""
  );
}

function attachmentsOf(message: LogMessage) {
  return storedMessageBlocks(message).filter(
    (block): block is Extract<MessageBlock, { kind: "file" | "image" }> =>
      block.kind === "file" || block.kind === "image",
  );
}

const authorOf = (role: string) => (role === "user" ? "user" : role === "bot" ? "agent" : "note");

/**
 * Opens one line of the view into the two it was made of, gives one message whole, or gives a
 * specialist's chat. Each answer is a page; a line is open only when the whole of it lies inside
 * the readable part of the log, so no argument can reach a message the run was not told of.
 */
export async function zoomLog(
  reader: ThreadLogReader,
  scope: ZoomScope,
  input: ZoomInput,
): Promise<ZoomResult> {
  const page = input.page ?? 0;
  if (input.agent !== undefined) {
    const chat = await reader.specialistChat(input.agent.trim(), scope.seqLimit);
    if (!chat) return { error: ZOOM_NO_SPECIALIST(input.agent.trim()) };
    const text = chat
      .map((message) => wholeText(message, scope))
      .filter(Boolean)
      .join("\n\n");
    const found = pageOf(text, page);
    if (!found)
      return { error: ZOOM_PAGE_PAST_THE_END(page, Math.ceil(text.length / ZOOM_PAGE_CHARS)) };
    return { result: { agent: input.agent.trim(), ...found } };
  }
  const { id, n } = input;
  if (id === undefined || n === undefined) return { error: ZOOM_NEEDS_ONE_TARGET };
  const key = nodeFromLabel(id, n);
  if (!key) return { error: ZOOM_BAD_LINE(id, n) };
  const messages = Math.min(await reader.leafCount(), scope.leafLimit ?? Number.POSITIVE_INFINITY);
  if (nodeEnd(key) > messages) return { error: ZOOM_PAST_THE_END(id, n, messages) };
  if (n === 1) {
    const leaf = await reader.leaf(id);
    if (!leaf) return { error: ZOOM_PAST_THE_END(id, n, messages) };
    const text = wholeText(leaf.message, scope);
    const found = pageOf(text, page);
    if (!found)
      return { error: ZOOM_PAGE_PAST_THE_END(page, Math.ceil(text.length / ZOOM_PAGE_CHARS)) };
    const files = attachmentsOf(leaf.message);
    return {
      result: { id, author: authorOf(leaf.message.role), ...found },
      ...(files.length ? { files } : {}),
    };
  }
  const children = childrenOf(key)!;
  const texts = await reader.nodeTexts(children);
  return {
    result: {
      id,
      n,
      lines: renderViewLines(children, (child) => texts.get(nodeId(child)))
        .split("\n")
        .filter(Boolean),
    },
  };
}

/** The date and time of one message of the log, in the user's time zone. */
export async function dateOfMessage(
  reader: ThreadLogReader,
  scope: Pick<ZoomScope, "leafLimit">,
  id: number,
  timeZone: string | null | undefined,
): Promise<{ error: string } | { id: number; date: string }> {
  const messages = Math.min(await reader.leafCount(), scope.leafLimit ?? Number.POSITIVE_INFINITY);
  const leaf = id < messages ? await reader.leaf(id) : undefined;
  if (!leaf) return { error: DATE_NO_MESSAGE(id, messages) };
  const utc = leaf.createdAt.toISOString().replace(/\.\d{3}Z$/, "Z");
  const local = timeZone ? localDateTime(leaf.createdAt, timeZone) : undefined;
  return { id, date: local ? `${local} (${timeZone}), ${utc} (UTC)` : `${utc} (UTC)` };
}

const MESSAGE_SELECT = {
  id: true,
  threadId: true,
  seq: true,
  role: true,
  authorUserId: true,
  blocks: true,
  clientNonce: true,
  toolHistory: true,
  createdAt: true,
} as const;

/** How many of the conversation's latest specialists are searched for a name. */
const SPECIALISTS_SEARCHED = 100;

export function prismaThreadLogReader(
  prisma: PrismaClient,
  thread: { id: string; spaceId: string; botId: string },
): ThreadLogReader {
  return {
    leafCount: async () => {
      const last = await prisma.chatLogEntry.findFirst({
        where: { threadId: thread.id },
        orderBy: { index: "desc" },
        select: { index: true },
      });
      return last ? last.index + 1 : 0;
    },
    leaf: async (index) => {
      const entry = await prisma.chatLogEntry.findUnique({
        where: { threadId_index: { threadId: thread.id, index } },
        select: { message: { select: MESSAGE_SELECT } },
      });
      return entry
        ? {
            index,
            seq: entry.message.seq,
            createdAt: entry.message.createdAt,
            message: entry.message,
          }
        : undefined;
    },
    nodeTexts: async (keys) => {
      const nodes = await readLogNodes(prisma, thread.id, keys);
      return new Map([...nodes].map(([id, node]) => [id, node.content] as const));
    },
    specialistChat: async (name, beforeSeq) => {
      const runs = await prisma.run.findMany({
        where: {
          trigger: "helper",
          spaceId: thread.spaceId,
          botId: thread.botId,
          sourceMessage: {
            threadId: thread.id,
            ...(beforeSeq === undefined ? {} : { seq: { lt: beforeSeq } }),
          },
        },
        orderBy: { createdAt: "desc" },
        take: SPECIALISTS_SEARCHED,
        select: { threadId: true, sourceMessage: { select: { id: true, blocks: true } } },
      });
      const wanted = name.toLowerCase();
      const run = runs.find(
        ({ sourceMessage }) =>
          sourceMessage &&
          storedMessageBlocks(sourceMessage).some(
            (block) => block.kind === "subagent" && block.name.trim().toLowerCase() === wanted,
          ),
      );
      if (!run) return undefined;
      return prisma.message.findMany({
        where: { threadId: run.threadId },
        orderBy: { seq: "asc" },
        select: MESSAGE_SELECT,
      });
    },
  };
}
