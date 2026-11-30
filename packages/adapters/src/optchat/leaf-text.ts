import type { MessageBlock } from "@rakazo/contracts";
import {
  blocksToAgentHistoryText,
  clipToolOutput,
  helperCardState,
  redactSecrets,
  toolStepOutcomeText,
} from "@rakazo/core";
import { isPartialReplyClientNonce, storedMessageBlocks } from "@rakazo/db";
import { PARTIAL_REPLY_NOTE } from "../messaging/automated-messages.prompt.js";
import { messageToAgentHistorySegments } from "../runs/assembly/reply-context.js";
import {
  leafLine,
  toolCallLine,
  toolEchoLine,
  toolStepLine,
  userLeafLine,
  workReportLine,
} from "./optchat.prompt.js";

/** What a leaf reads of a stored message. */
export type LogMessage = {
  id: string;
  threadId: string;
  role: string;
  blocks: unknown;
  authorUserId: string | null;
  clientNonce: string | null;
  toolHistory: string | null;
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
 * The text a message's node is built from, or undefined for a message that reads as nothing and
 * so has no place in the log. A reply carries its kept tool calls as `tool` and `echo` lines, the
 * output clipped to its head and tail.
 */
export function leafSource(message: LogMessage, options: LeafOptions = {}): LeafSource | undefined {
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
  if (message.role === "user") {
    return { text: userLeafLine(speaker, blocksToAgentHistoryText(blocks)), deferred: false };
  }
  if (message.role === "system") {
    return { text: leafLine("note", blocksToAgentHistoryText(blocks)), deferred: false };
  }
  const reply = replyLines(message, blocks);
  const partial = isPartialReplyClientNonce(message.clientNonce) ? [PARTIAL_REPLY_NOTE] : [];
  return { text: [...reply, ...partial].join("\n"), deferred: false };
}

function replyLines(message: LogMessage, blocks: MessageBlock[]): string[] {
  const segments = messageToAgentHistorySegments(message);
  if (!segments) {
    const text = blocksToAgentHistoryText(blocks);
    return text ? [leafLine("agent", text)] : [];
  }
  return segments.flatMap((segment) => {
    if ("text" in segment) return segment.text ? [leafLine("agent", segment.text)] : [];
    return segment.steps.flatMap((step) => {
      const note = step.note?.trim() ? [leafLine("agent", step.note.trim())] : [];
      if (!step.tool || !step.calls?.length) {
        return [...note, toolStepLine(step.label, step.count, toolStepOutcomeText(step))];
      }
      const { tool } = step;
      return [
        ...note,
        ...step.calls.flatMap((call) => [
          toolCallLine(tool, call.arguments),
          ...(call.result !== undefined || call.failed
            ? [toolEchoLine(call.result && clipToolOutput(call.result), call.failed)]
            : []),
        ]),
      ];
    });
  });
}
