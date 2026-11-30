import { dateOfMessage, prismaThreadLogReader, zoomLog } from "../../optchat/zoom.js";
import { ZOOM_NO_LOG } from "../../optchat/zoom.prompt.js";
import { DateInputSchema, ZoomInputSchema } from "../../tools/builtin-optchat.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import type { ToolHandlers } from "./run-tool-gate.js";
import { withoutBlankFields } from "./run-tools-memory.js";

/** The log a run may read, from the conversation assembly gave it: no argument can name another. */
function logOf(ctx: RunContext) {
  const { optchat } = ctx.source;
  if (!optchat) return undefined;
  return {
    optchat,
    reader: prismaThreadLogReader(ctx.deps.prisma, {
      id: optchat.threadId,
      spaceId: ctx.run.spaceId,
      botId: ctx.run.botId,
      userId: ctx.run.userId,
    }),
  };
}

/** The conversation's log: opening a line of the view or a message, and when a message was sent. */
export const optchatTools: ToolHandlers = {
  async zoom(ctx, call) {
    const log = logOf(ctx);
    if (!log) return call.finish({ error: ZOOM_NO_LOG });
    const parsed = ZoomInputSchema.safeParse(withoutBlankFields(call.args));
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { optchat } = log;
    const opened = await zoomLog(
      log.reader,
      {
        ...(optchat.leafLimit === undefined ? {} : { leafLimit: optchat.leafLimit }),
        ...(optchat.seqLimit === undefined ? {} : { seqLimit: optchat.seqLimit }),
        toolCalls: optchat.toolCalls,
        secrets: ctx.secrets,
      },
      parsed.data,
    );
    if ("error" in opened) return call.finish(opened);
    // Files the model can now see are copied before its next computer tool.
    ctx.computer.copyEarlierFiles(opened.files ?? []);
    return call.finish(opened.result);
  },
  async date(ctx, call) {
    const log = logOf(ctx);
    if (!log) return call.finish({ error: ZOOM_NO_LOG });
    const parsed = DateInputSchema.safeParse(withoutBlankFields(call.args));
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const user = await ctx.deps.prisma.user.findUnique({
      where: { id: ctx.run.userId },
      select: { timezone: true },
    });
    return call.finish(
      await dateOfMessage(
        log.reader,
        log.optchat.leafLimit === undefined ? {} : { leafLimit: log.optchat.leafLimit },
        parsed.data.id,
        user?.timezone,
      ),
    );
  },
};
