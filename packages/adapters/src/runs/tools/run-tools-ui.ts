import type { UiSurface } from "@rakazo/contracts";
import {
  MessageBlock,
  parseUiSurface,
  patchUiSurface,
  submittedUiData,
  UiSubmittedSchema,
  UiSurfaceSchema,
} from "@rakazo/contracts";
import { argumentGiven } from "@rakazo/core";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { redactConnectorPayload } from "../../integrations/connector-safety.js";
import { UI_TOOL_GUIDE } from "../../tools/builtin-ui.prompt.js";
import type { RunContext } from "../assembly/run-context.js";
import { publishMessage, runLeaseFor } from "../assembly/run-messages.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

const INVALID =
  "The interface has problems, so nothing was shown. Fix them and call show_ui again.";
const INVALID_CHANGE =
  "The change has problems, so the interface was not changed. Fix them and call show_ui again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every string the bot wrote into the interface, with the run's secrets redacted: it is shown to the person. */
function redactedInput(ctx: RunContext, args: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactConnectorPayload(args, ctx.secrets);
  return isRecord(redacted) ? redacted : args;
}

async function showSurface(ctx: RunContext, input: Record<string, unknown>) {
  const parsed = parseUiSurface(input);
  if (parsed.issues) return { error: INVALID, issues: parsed.issues };
  const message = await publishMessage(ctx.deps, ctx.run, "bot", [
    { kind: "ui", surface: parsed.surface },
  ]);
  if (!message) return { error: "An interface cannot be shown in this run." };
  return { ok: true, messageId: message.id };
}

type Change =
  | { issues: string[] }
  | { missing: true }
  | { messageId: string; seq: number; botId: string };

/**
 * Applies the patch to a surface this chat holds. A surface the person already sent keeps the
 * values they sent as its data and becomes interactive again, so a follow-up can show results
 * beside their answers.
 */
async function changeSurface(
  ctx: RunContext,
  messageId: string,
  patch: Record<string, unknown>,
): Promise<Change> {
  const { deps, run } = ctx;
  return deps.prisma.$transaction(async (tx) => {
    // Thread row first, as the person's submit and every run write take it.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${run.threadId} FOR UPDATE`;
    const message = await tx.message.findFirst({
      where: { id: messageId, threadId: run.threadId, role: "bot" },
      select: { id: true, blocks: true, botId: true },
    });
    const stored = message ? storedMessageBlocks(message).find((b) => b.kind === "ui") : undefined;
    const block = MessageBlock.safeParse(stored);
    if (!message || !stored || !block.success || block.data.kind !== "ui") return { missing: true };
    const surface = UiSurfaceSchema.safeParse(block.data.surface);
    if (!surface.success) return { missing: true };
    const submitted = UiSubmittedSchema.safeParse(block.data.submitted);
    const data = submittedUiData(surface.data, submitted.success ? submitted.data : undefined);
    const patched = patchUiSurface(
      { ...surface.data, ...(isRecord(data) ? { data } : {}) } satisfies UiSurface,
      patch,
    );
    if (patched.issues) return { issues: patched.issues };
    const next = { kind: "ui" as const, surface: patched.surface };
    const changed = changeMessageBlocks(message, (entry) => (entry === stored ? next : entry));
    if (!changed) return { missing: true };
    await tx.message.update({ where: { id: message.id }, data: { blocks: changed.stored } });
    const botId = message.botId ?? run.botId;
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: run.threadId,
      botId,
      runId: run.id,
      lease: runLeaseFor(deps, run.id),
      type: "thread.message.updated",
      payload: { messageId: message.id, role: "bot", blocks: changed.blocks },
    });
    return { messageId: message.id, seq: event.seq, botId };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
}

async function updateSurface(ctx: RunContext, messageId: string, patch: Record<string, unknown>) {
  const changed = await changeSurface(ctx, messageId, patch);
  if ("issues" in changed) return { error: INVALID_CHANGE, issues: changed.issues };
  if ("missing" in changed) {
    return { error: "No interface with that messageId was shown in this chat." };
  }
  await ctx.deps.events.notify(ctx.run.threadId, changed.seq);
  return { ok: true, messageId: changed.messageId };
}

async function showUi(ctx: RunContext, call: ToolCall) {
  const { args } = call;
  if (args.help === true) return { guide: UI_TOOL_GUIDE };
  const { messageId, help: _help, ...rest } = redactedInput(ctx, args);
  if (argumentGiven(messageId)) {
    return typeof messageId === "string"
      ? updateSurface(ctx, messageId, rest)
      : { error: "messageId must be the id a show_ui result returned." };
  }
  return showSurface(ctx, rest);
}

export const uiTools: ToolHandlers = {
  async show_ui(ctx, call) {
    return call.finish(await showUi(ctx, call));
  },
};
