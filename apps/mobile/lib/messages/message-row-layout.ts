import { isApprovalAskBlock, isSecretAskBlock } from "@rakazo/core";
import type { MobileMessage } from "../api/mobile-types";
import { isCenteredAgentEvent, THREAD_COLUMN_GUTTER } from "./message-presentation";

const COLUMN_PADDING = THREAD_COLUMN_GUTTER * 2;

/** Cards with controls and centered events use all of the space beside any activity avatar. */
export function messageRowLayout(
  blocks: MobileMessage["blocks"],
  {
    activityBotId,
    inGroup,
    columnWidth,
  }: {
    activityBotId?: string;
    inGroup: boolean;
    columnWidth: number;
  },
) {
  const full =
    isCenteredAgentEvent(blocks) ||
    blocks.some(
      (block) =>
        isSecretAskBlock(block) ||
        block.kind === "steps" ||
        block.kind === "subagent" ||
        block.kind === "cloud_agent" ||
        block.kind === "app_connect" ||
        block.kind === "feedback_receipt" ||
        block.kind === "mcp_approval" ||
        block.kind === "tool_question" ||
        block.kind === "ui" ||
        block.kind === "app" ||
        block.kind === "page" ||
        (block.kind === "ask" &&
          block.status !== "answered" &&
          Boolean(block.actions?.length) &&
          !isApprovalAskBlock(block) &&
          !block.instructionUpdate &&
          !block.settingsUpdate),
    );
  const gutter = activityBotId ? (inGroup ? 28 : 36) : 0;
  return {
    width: full ? "100%" : undefined,
    maxWidth: full ? "100%" : activityBotId ? undefined : "90%",
    menuFullWidth: full,
    menuMaxWidth:
      full || activityBotId
        ? columnWidth - COLUMN_PADDING - gutter
        : (columnWidth - COLUMN_PADDING) * 0.9,
  } as const;
}
