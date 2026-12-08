import { MAIL_BODY_MAX } from "@rakazo/adapter-kit";
import type { ActionApprovalRule } from "@rakazo/core";
import { deadlineSignal } from "@rakazo/core";
import { listApprovalRules, recordUsage } from "@rakazo/db";
import { mailTaskChecker } from "../../mail-tasks/mail-task-check.js";
import { mailTaskHandle } from "../../mail-tasks/mail-task-handle.js";
import type { RoundMessage } from "../../mail-tasks/mail-task-record.js";
import { recordMailTaskRound } from "../../mail-tasks/mail-task-record.js";
import { MAIL_TASKS_UNAVAILABLE } from "../../mail-tasks/mail-task-record.prompt.js";
import { userMemoryDate } from "../../memory/memory-expiry.js";
import {
  BRIEFING_MAIL_TOTAL,
  BRIEFING_MAIL_WINDOW_MS,
  briefingMailAccount,
} from "../../morning-briefing/briefing-gather.js";
import { isBriefingRun } from "../../morning-briefing/briefing-run.js";
import { OFFICE_NOTES_UNAVAILABLE } from "../../office-notes/office-notes.prompt.js";
import { armOfficeNotesTidy } from "../../office-notes/office-notes-access.js";
import { loadNotesAuthority } from "../../office-notes/office-notes-authority.js";
import { NotesReader, recordOfficeNotes } from "../../office-notes/office-notes-store.js";
import { mailReadRefusal } from "../../personal-mail/mail-account.js";
import {
  MAIL_TASKS_TOOL,
  RecordMailTasksInputSchema,
} from "../../tools/builtin-mail-tasks.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { notesEnv } from "./run-tools-office.js";

/** Bounds the independent check, so a slow decision model never holds the briefing back. */
const CHECK_DEADLINE_MS = 90_000;
/** Mail that came in after the note was read pushes older messages out of a short listing. */
const LISTING_SLACK = 10;
/** The briefing is read just before its run starts; this covers the gap and clock difference. */
const WINDOW_SLACK_MS = 10 * 60_000;

/**
 * The inbox as the briefing read it, with bodies, never what the model passes. Messages that came
 * in after this run started are left out, so every message here was in the note or older.
 */
async function readInbox(ctx: RunContext): Promise<RoundMessage[] | undefined> {
  const { deps, run } = ctx;
  const account = briefingMailAccount(deps.connectors, ctx.context);
  if (!account) return undefined;
  const rules = (await listApprovalRules(deps.prisma, {
    userId: run.userId,
    spaceId: run.spaceId,
  })) as ActionApprovalRule[];
  if (mailReadRefusal(account, rules)) return undefined;
  const started = run.createdAt.getTime();
  const now = (deps.now?.() ?? new Date()).getTime();
  const response = await account.provider.recentInbox(
    account.connection,
    {
      sinceMs: BRIEFING_MAIL_WINDOW_MS + Math.max(0, now - started) + WINDOW_SLACK_MS,
      total: BRIEFING_MAIL_TOTAL + LISTING_SLACK,
      bodies: true,
    },
    ctx.context,
  );
  if (response.status !== "ok") return undefined;
  return response.messages
    .filter((message) => Date.parse(message.receivedAt) <= started)
    .slice(0, BRIEFING_MAIL_TOTAL)
    .map((message) => ({
      id: mailTaskHandle(message.id),
      sender: message.fromName || message.fromAddress,
      from: message.fromName ? `${message.fromName} <${message.fromAddress}>` : message.fromAddress,
      subject: message.subject,
      body: (message.body || message.preview).slice(0, MAIL_BODY_MAX),
      receivedAt: message.receivedAt,
      ...(message.thread ? { thread: message.thread } : {}),
    }));
}

async function recordMailTasks(ctx: RunContext, call: ToolCall) {
  const parsed = RecordMailTasksInputSchema.safeParse(call.args);
  if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
  const { deps, run, runId, bot } = ctx;
  const env = await notesEnv(ctx, MAIL_TASKS_TOOL);
  if (!env || !isBriefingRun(run))
    return call.finish(refusal("notes_unavailable", OFFICE_NOTES_UNAVAILABLE));
  const inbox = await readInbox(ctx);
  if (!inbox) return call.finish(refusal("mail_unavailable", MAIL_TASKS_UNAVAILABLE));

  const operationId = `mail-task-check:${runId}`;
  const checker = mailTaskChecker(process.env, {
    onUsage: (event) =>
      recordUsage(deps.prisma, event, {
        spaceId: run.spaceId,
        userId: run.userId,
        botId: bot.id,
        runId,
        parentRunId: runId,
        operationId,
        operationKind: "setup",
        fundingSource: "operator",
      }),
  });
  const reader = new NotesReader(env);
  const [authority, today] = await Promise.all([
    loadNotesAuthority(ctx),
    userMemoryDate(deps.prisma, run.userId, deps.now?.() ?? new Date()),
  ]);
  const result = await recordMailTaskRound({
    inbox,
    claims: parsed.data.messages,
    checker,
    context: { ...ctx.context, signal: deadlineSignal(CHECK_DEADLINE_MS, ctx.context.signal) },
    record: async (entries) => {
      const outcome = await recordOfficeNotes(reader, { entries }, authority, today);
      if (outcome.wrote) await armOfficeNotesTidy(deps.jobs, bot.id, deps.now?.());
    },
  });
  return call.finish(result);
}

/** The tasks a briefing's mail asks of the owner, checked twice before they become commitments. */
export const mailTaskHandlers: ToolHandlers = { [MAIL_TASKS_TOOL]: recordMailTasks };
