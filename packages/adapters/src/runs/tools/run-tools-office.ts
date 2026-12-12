import { disabledBuiltinToolSet } from "@rakazo/contracts";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import { userMemoryDate } from "../../memory/memory-expiry.js";
import {
  OFFICE_NOTES_BULK_NOT_OWNER,
  OFFICE_NOTES_FIND_NEEDS_QUERIES,
  OFFICE_NOTES_FORGOT_SEPARATE,
  OFFICE_NOTES_NO_ARGUMENTS,
  OFFICE_NOTES_SEEN_TRAILER,
  OFFICE_NOTES_UNAVAILABLE,
} from "../../office-notes/office-notes.prompt.js";
import { armOfficeNotesTidy, officeNotesAccess } from "../../office-notes/office-notes-access.js";
import { loadNotesAuthority } from "../../office-notes/office-notes-authority.js";
import type { NotesEnv } from "../../office-notes/office-notes-store.js";
import {
  forgetAllOfficeNotes,
  lookupOfficeNotes,
  NotesReader,
  recordOfficeNotes,
} from "../../office-notes/office-notes-store.js";
import {
  LookUpNotesInputSchema,
  UpdateNotesInputSchema,
} from "../../tools/builtin-office.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { markReadOutsideContent } from "../assembly/run-context.js";
import { loadRunOrigin } from "../lifecycle/run-origin.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

/**
 * Declarations are not an authorization boundary, so every call asks again: the key is
 * configured, the run was offered the tool, neither note tool is turned off, and the run is the
 * Chief's own, for its owner, in a private Space.
 */
export async function notesEnv(ctx: RunContext, tool: string): Promise<NotesEnv | undefined> {
  const { deps, run, bot, thread } = ctx;
  const delegated = run.trigger === BACKGROUND_HELPER_TRIGGER;
  const disabled = disabledBuiltinToolSet(bot.disabledBuiltinTools);
  if (
    !deps.officeNotesKey ||
    (delegated && tool !== "look_up_notes") ||
    disabled.has("look_up_notes") ||
    disabled.has("update_notes") ||
    !ctx.tools.offered.some((offered) => offered.name === tool)
  )
    return undefined;
  const access = await officeNotesAccess(deps, {
    run,
    origin: delegated ? await loadRunOrigin(deps.prisma, run) : null,
    bot,
    thread,
    botId: bot.id,
    ownerComputerRoutine: ctx.source.ownerComputerRoutine,
    messagingChannelRun: ctx.source.messagingChannelRun,
  });
  if (!access.allowed) return undefined;
  return {
    memory: deps.memory,
    prisma: deps.prisma,
    context: ctx.context,
    botId: bot.id,
    notesKey: deps.officeNotesKey,
    sourceRunId: ctx.runId,
    sourceThreadId: thread.id,
  };
}

const today = (ctx: RunContext) =>
  userMemoryDate(ctx.deps.prisma, ctx.run.userId, ctx.deps.now?.() ?? new Date());

async function lookUp(ctx: RunContext, call: ToolCall) {
  const parsed = LookUpNotesInputSchema.safeParse(call.args);
  if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
  if (parsed.data.action === "find" && !parsed.data.queries?.length)
    return call.finish({ error: OFFICE_NOTES_FIND_NEEDS_QUERIES });
  const env = await notesEnv(ctx, "look_up_notes");
  if (!env) return call.finish(refusal("notes_unavailable", OFFICE_NOTES_UNAVAILABLE));
  const found = await lookupOfficeNotes(new NotesReader(env), parsed.data, await today(ctx));
  const result = { ...found, note: OFFICE_NOTES_SEEN_TRAILER };
  // What the notes hold came from connected apps as much as from the owner, so it is outside text.
  if (JSON.stringify(found).includes('"ref"')) await markReadOutsideContent(ctx, result);
  return call.finish(result);
}

async function update(ctx: RunContext, call: ToolCall) {
  const parsed = UpdateNotesInputSchema.safeParse(call.args);
  if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
  const { entries, forget, forgetAll } = parsed.data;
  if (!entries?.length && !forget?.length && !forgetAll)
    return call.finish({ error: OFFICE_NOTES_NO_ARGUMENTS });
  const env = await notesEnv(ctx, "update_notes");
  if (!env) return call.finish(refusal("notes_unavailable", OFFICE_NOTES_UNAVAILABLE));
  const authority = await loadNotesAuthority(ctx);
  if (forgetAll) {
    // The owner's card answered it, or the owner chose never to be asked.
    const approved = call.nextApprovedTool === call.name || call.bypassApproval;
    if (!authority.ownerRun || !approved)
      return call.finish(refusal("notes_bulk_not_owner", OFFICE_NOTES_BULK_NOT_OWNER));
    const removed = await forgetAllOfficeNotes(env, forgetAll);
    return call.finish({ ok: true, removed, note: OFFICE_NOTES_FORGOT_SEPARATE });
  }
  const outcome = await recordOfficeNotes(
    new NotesReader(env),
    { entries, forget },
    authority,
    await today(ctx),
  );
  if (outcome.wrote) await armOfficeNotesTidy(ctx.deps.jobs, ctx.bot.id, ctx.deps.now?.());
  return call.finish({
    ok: true,
    entries: outcome.entries,
    forgotten: outcome.forgotten,
    pinned: outcome.pinned,
  });
}

/** The Chief's notes on people, meetings and commitments. */
export const officeTools: ToolHandlers = {
  look_up_notes: lookUp,
  update_notes: update,
};
