import { CHIEF_KIND } from "@rakazo/db";
import * as z from "zod";
import {
  cancelPrepTask,
  EVENT_ID_PATTERN,
  listPrepTasks,
  setPrepTask,
} from "../../routines/chief-tasks.js";
import { userTimeZone } from "../../tools/schedule-tools.js";
import type { ToolHandlers } from "./run-tool-gate.js";

const WakeInput = z.object({
  action: z.enum(["set", "cancel", "list"]),
  eventId: z.string().trim().regex(EVENT_ID_PATTERN).optional(),
  minutesBefore: z.number().int().min(1).max(1440).default(15),
});

/**
 * The Chief's own scheduled preparation. It carries no model text: the wake time comes from the
 * provider's start of an event this run read, and the instruction is fixed.
 */
export const wakeTools: ToolHandlers = {
  async wake(ctx, call) {
    const { deps, run, bot, thread } = ctx;
    const input = WakeInput.safeParse(call.args);
    if (!input.success)
      return call.finish({ error: "Pass action and, for set or cancel, eventId." });
    if (
      bot.kind !== CHIEF_KIND ||
      run.userId !== bot.userId ||
      thread.groupId ||
      thread.externalConversationId
    )
      return call.finish({ error: "Only the assistant's own chat can schedule its preparation." });
    const { action, eventId, minutesBefore } = input.data;
    const own = { userId: run.userId, botId: bot.id };
    if (action === "list") return call.finish({ tasks: await listPrepTasks(deps, own) });
    if (!eventId) return call.finish({ error: "eventId is required." });
    if (action === "cancel")
      return call.finish({ ok: true, ...(await cancelPrepTask(deps, { ...own, eventId })) });
    const event = ctx.state.calendarEvents.get(eventId);
    if (!event)
      return call.finish({
        error:
          "Read the event with list_calendar_events first. Only events from a connected calendar can be prepared.",
      });
    if (event.allDay) return call.finish({ error: "An all-day event has no time to prepare for." });
    const result = await setPrepTask(deps, {
      ...own,
      spaceId: run.spaceId,
      threadId: thread.id,
      eventId,
      start: new Date(event.start),
      minutesBefore,
      timeZone: await userTimeZone(deps.prisma, run.userId),
    });
    return call.finish("error" in result ? result : { ok: true, ...result });
  },
};
