import { cancelUpcoming, listUpcoming } from "@rakazo/adapters";
import type { RouterContext } from "./context.js";

/** What the assistant has scheduled for itself, shown to its owner under Coming up. */
export function upcomingRoutes(ctx: RouterContext) {
  const { deps, repos, authed } = ctx;
  return {
    upcoming: {
      list: authed.upcoming.list.handler(async ({ context, input }) => {
        const { actor } = context;
        await repos.getBot(actor, input.botId);
        return listUpcoming(deps, {
          spaceId: actor.spaceId,
          userId: actor.userId,
          botId: input.botId,
        });
      }),
      cancel: authed.upcoming.cancel.handler(async ({ context, input }) => {
        const { actor } = context;
        await repos.getBot(actor, input.botId);
        await cancelUpcoming(deps, { id: input.id, userId: actor.userId, botId: input.botId });
        return { ok: true as const };
      }),
    },
  };
}
