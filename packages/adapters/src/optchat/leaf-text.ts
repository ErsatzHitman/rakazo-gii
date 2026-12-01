import type { MessageBlock } from "@rakazo/contracts";
import { blocksToAgentHistoryText, helperCardState, redactSecrets } from "@rakazo/core";
import { isPartialReplyClientNonce, mayBeChannelMessage, storedMessageBlocks } from "@rakazo/db";
import { PARTIAL_REPLY_NOTE } from "../messaging/automated-messages.prompt.js";
import { leafLine, userLeafLine, workReportLine } from "./optchat.prompt.js";

/** What a leaf reads of a stored message. */
export type LogMessage = {
  id: string;
  threadId: string;
  role: string;
  blocks: unknown;
  authorUserId: string | null;
  clientNonce: string | null;
};

export type LeafSource = {
  /** The message as the summary reads it: lines tagged by kind, `kind: text`. */
  text: string;
  /** A specialist still working: its leaf is built once its card settles, never before. */
  deferred: boolean;
};

export type LeafOptions = {
  /** Who spoke, in a space several people share. */
  speaker?: string;
  secrets?: readonly string[];
};

type SpecialistCard = Extract<MessageBlock, { kind: "subagent" }>;

/**
 * The text a message's node is built from, or undefined for a message that has no place in the
 * log: one that reads as nothing, and one only some runs of the conversation may read, as those
 * from a connected chat app are. A leaf holds what every member of the conversation reads: the
 * words, who wrote them and the names of attachments. What a reply's tool calls were sent and
 * returned is never in it.
 */
export function leafSource(message: LogMessage, options: LeafOptions = {}): LeafSource | undefined {
  if (mayBeChannelMessage(message)) return undefined;
  const blocks = storedMessageBlocks(message);
  const card = blocks.find((block): block is SpecialistCard => block.kind === "subagent");
  const built = card ? specialistLeaf(card) : kindLeaf(message, blocks, options.speaker);
  if (!built?.text.trim()) return undefined;
  const secrets = options.secrets ?? [];
  return { ...built, text: secrets.length ? redactSecrets(built.text, secrets) : built.text };
}

function specialistLeaf(card: SpecialistCard): LeafSource {
  const state = helperCardState(card);
  const outcome = state.stopped ? "stopped" : state.failed ? "failed" : "completed";
  return {
    text: workReportLine(card.name, outcome, state.body),
    deferred: card.status === "running",
  };
}

function kindLeaf(
  message: LogMessage,
  blocks: MessageBlock[],
  speaker: string | undefined,
): LeafSource {
  const text = blocksToAgentHistoryText(blocks);
  if (message.role === "user") return { text: userLeafLine(speaker, text), deferred: false };
  if (message.role === "system") return { text: leafLine("note", text), deferred: false };
  const partial = isPartialReplyClientNonce(message.clientNonce) ? [PARTIAL_REPLY_NOTE] : [];
  return {
    text: [...(text ? [leafLine("agent", text)] : []), ...partial].join("\n"),
    deferred: false,
  };
}
