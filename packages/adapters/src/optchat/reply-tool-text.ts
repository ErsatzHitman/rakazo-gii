import { clipToolOutput, redactSecrets, toolStepOutcomeText } from "@rakazo/core";
import { isPartialReplyClientNonce, storedMessageBlocks } from "@rakazo/db";
import { PARTIAL_REPLY_NOTE } from "../messaging/automated-messages.prompt.js";
import { messageToAgentHistorySegments } from "../runs/assembly/reply-context.js";
import type { LogMessage } from "./leaf-text.js";
import { leafLine, toolCallLine, toolEchoLine, toolStepLine } from "./optchat.prompt.js";

/**
 * A reply as its own author reads it back: with the tool calls it kept, as `tool` and `echo`
 * lines, each output clipped to its head and tail. Undefined for a message with no tool steps, and
 * for one that is not a reply: the log's own text of it is all there is. The caller decides whose
 * tool history a run may read, and passes `toolHistory` only then.
 */
export function replyWithToolCalls(
  message: LogMessage & { toolHistory: string | null },
  secrets: readonly string[] = [],
): string | undefined {
  if (message.role !== "bot" || !message.toolHistory) return undefined;
  const blocks = storedMessageBlocks(message);
  if (blocks.some((block) => block.kind === "subagent")) return undefined;
  const segments = messageToAgentHistorySegments(message);
  if (!segments) return undefined;
  const lines = segments.flatMap((segment) => {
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
  const partial = isPartialReplyClientNonce(message.clientNonce) ? [PARTIAL_REPLY_NOTE] : [];
  const text = [...lines, ...partial].join("\n");
  return secrets.length ? redactSecrets(text, secrets) : text;
}
