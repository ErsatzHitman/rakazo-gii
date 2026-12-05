import { getMorningBriefing, setMorningBriefing } from "../routines/morning-briefing.js";
import type { RouterContext } from "./context.js";

/** The one switch for the Chief's morning briefing, a routine on the Chief under the hood. */
export function morningBriefingRoutes(ctx: RouterContext) {
  const { authed } = ctx;
  return {
    morningBriefing: {
      get: authed.morningBriefing.get.handler(({ context, input }) =>
        getMorningBriefing(ctx, context.actor, input.botId),
      ),
      set: authed.morningBriefing.set.handler(({ context, input }) =>
        setMorningBriefing(ctx, context.actor, input),
      ),
    },
  };
}
