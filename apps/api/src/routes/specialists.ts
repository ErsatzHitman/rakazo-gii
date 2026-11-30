import { findSpecialistRun, getSpecialist, listSpecialists } from "../specialists/specialists.js";
import { stopThreadRuns } from "../threads/thread-stop.js";
import type { RouterContext } from "./context.js";
import { HEARTBEAT, THREAD_MESSAGE_PAGE_SIZE, withHeartbeats } from "./shared.js";

export function specialistsRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  return {
    specialists: {
      list: authed.specialists.list.handler(({ context }) =>
        listSpecialists(deps.prisma, context.actor),
      ),
      get: authed.specialists.get.handler(({ context, input }) =>
        getSpecialist(deps.prisma, context.actor, input.runId, THREAD_MESSAGE_PAGE_SIZE),
      ),
      subscribe: authed.specialists.subscribe.handler(async function* ({ context, input }) {
        const { run } = await findSpecialistRun(deps.prisma, context.actor, input.runId);
        const head = await deps.prisma.event.findFirst({
          where: { threadId: run.threadId },
          orderBy: { seq: "desc" },
          select: { seq: true },
        });
        // Opening is the catch-up: the inspector reads the specialist again on it.
        yield { type: "change" as const };
        const frames = withHeartbeats(context, (signal) =>
          deps.events.follow(run.threadId, head?.seq ?? -1, signal),
        );
        for await (const frame of frames) {
          yield { type: frame === HEARTBEAT ? ("heartbeat" as const) : ("change" as const) };
        }
      }),
      stop: authed.specialists.stop.handler(async ({ context, input }) => {
        const { chief, run } = await findSpecialistRun(deps.prisma, context.actor, input.runId);
        await stopThreadRuns(deps, context.actor, chief.target, run.sourceMessageId ?? undefined);
        return { ok: true as const };
      }),
    },
  };
}
