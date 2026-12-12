import {
  ASSIGNED_HELPER_NONCE_PREFIX,
  ASSIGNED_RESULT_NONCE_PREFIX,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
} from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";

const workFields = {
  id: true,
  taskId: true,
  delegatedFromRunId: true,
  sourceMessageId: true,
  status: true,
  error: true,
  createdAt: true,
  completedAt: true,
  botOutcomeReturnedAt: true,
} as const;

/** One occurrence includes the dispatcher, its specialist and the Chief's final reply.
 * Follow the two server-created links in batches so history keeps one row per occurrence. */
export async function assignedRoutineWork(
  prisma: Pick<PrismaClient, "run">,
  scope: { spaceId: string; botId: string },
  dispatches: readonly { id: string; specialistProfileId: string | null }[],
) {
  const ids = dispatches.filter((run) => run.specialistProfileId).map((run) => run.id);
  const children = (parents: string[], trigger: string, prefix: string) => ({
    spaceId: scope.spaceId,
    botId: scope.botId,
    trigger,
    delegatedFromRunId: { in: parents },
    clientNonce: { startsWith: prefix },
  });
  const helpers = ids.length
    ? await prisma.run.findMany({
        where: children(ids, BACKGROUND_HELPER_TRIGGER, ASSIGNED_HELPER_NONCE_PREFIX),
        select: { ...workFields, sourceMessage: { select: { id: true, blocks: true } } },
      })
    : [];
  const results = helpers.length
    ? await prisma.run.findMany({
        where: children(
          helpers.map((run) => run.id),
          HELPER_RESULT_TRIGGER,
          ASSIGNED_RESULT_NONCE_PREFIX,
        ),
        select: workFields,
      })
    : [];
  const byHelper = new Map(results.map((run) => [run.delegatedFromRunId, run]));
  return new Map(
    helpers.map(({ sourceMessage, ...helper }) => {
      // A specialist can finish normally but report that the task itself failed.
      const reportedFailure =
        helper.status === "completed" &&
        !!sourceMessage &&
        storedMessageBlocks(sourceMessage).some(
          (block) =>
            block.kind === "subagent" &&
            (block.status === "failed" ||
              block.report?.state === "blocked" ||
              block.report?.state === "needs_input"),
        );
      return [
        helper.delegatedFromRunId,
        { helper, reportedFailure, result: byHelper.get(helper.id) },
      ];
    }),
  );
}
