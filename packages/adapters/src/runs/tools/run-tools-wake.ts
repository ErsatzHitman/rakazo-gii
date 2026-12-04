import { CHIEF_KIND } from "@rakazo/db";
import * as z from "zod";
import { listPrepTasks, skipPrepTask } from "../../routines/chief-tasks.js";
import type { ToolHandlers } from "./run-tool-gate.js";

const WakeInput = z.object({
  action: z.enum(["cancel", "list"]),
  eventId: z.string().trim().min(1).max(512).optional(),
});

/**
 * The Chief's own scheduled preparation. The system makes it for every meeting with other
 * attendees; the Chief can only see it and skip one the owner does not want.
 */
export const wakeTools: ToolHandlers = {
  async wake(ctx, call) {
    const { deps, run, bot, thread } = ctx;
    const input = WakeInput.safeParse(call.args);
    if (!input.success) return call.finish({ error: "Pass action and, for cancel, eventId." });
    if (
      bot.kind !== CHIEF_KIND ||
      run.userId !== bot.userId ||
      thread.groupId ||
      thread.externalConversationId
    )
      return call.finish({ error: "Only the assistant's own chat can schedule its preparation." });
    const { action, eventId } = input.data;
    const own = { userId: run.userId, botId: bot.id };
    if (action === "list") return call.finish({ tasks: await listPrepTasks(deps, own) });
    if (!eventId) return call.finish({ error: "eventId is required." });
    return call.finish({ ok: true, ...(await skipPrepTask(deps, { ...own, eventId })) });
  },
};
