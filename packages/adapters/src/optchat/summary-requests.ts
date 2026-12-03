import type { AgentRunRequest, AgentRuntime, JobPublisher } from "@rakazo/adapter-kit";
import { optchatSummarizeJob, optchatSummarizeJobKey } from "@rakazo/adapter-kit";
import { pollUntil } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { LeaseHeldError, runAsTenant, withLease } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { CHIEF_THREAD_SELECT, isChiefThread } from "./chief-thread.js";
import { leavesPendingBefore } from "./log-boundary.js";
import type { SummarizedThread } from "./log-store.js";
import { prismaLogStore } from "./log-store.js";
import { createNodeCompactor } from "./node-compactor.js";
import type { PassResult, SummaryPorts } from "./summarizer.js";
import { runSummaryPass } from "./summarizer.js";

/** What summarizing a conversation log needs; `executor.resolveModel` is the model resolver. */
export interface OptChatDeps {
  prisma: PrismaClient;
  runtime: AgentRuntime;
  jobs: JobPublisher;
  resolveModel: (scope: {
    userId: string;
    spaceId: string;
    botId?: string;
  }) => Promise<AgentRunRequest["model"]>;
  /** Values that must not reach a summary. */
  secrets?: readonly string[];
}

export type SummaryOptions = {
  /** No node is started after this time (epoch milliseconds). */
  deadline?: number;
  /** The member whose turn asked, who pays for the calls; the thread's owner when absent. */
  requesterId?: string;
  /** Build only the leaves of messages before this `seq`, and no merge: see `PassOptions`. */
  leavesBeforeSeq?: number;
};

/** How long one pass may run before its backup job is due to run it again. */
export const OPTCHAT_PASS_TIMEOUT_MS = 5 * 60_000;
const BACKUP_MARGIN_MS = 60_000;
const LEASE_TTL_MS = 60_000;
/** How often a turn waiting on another process's pass looks again. */
const WAIT_INTERVAL_MS = 250;
const HELD_WAIT_MS = 2_000;

export type PassOutcome = ({ status: "ran" } & PassResult) | { status: "held" | "skipped" };

/**
 * Only the Chief of Staff's own thread has a log, the one its runs read a view of: other bots',
 * group, messaging and helper threads never do, so none of them is summarized.
 */
async function summarizedThread(
  prisma: PrismaClient,
  threadId: string,
): Promise<SummarizedThread | undefined> {
  const thread = await prisma.thread.findUnique({
    where: { id: threadId },
    select: { id: true, spaceId: true, userId: true, ...CHIEF_THREAD_SELECT },
  });
  if (!thread?.botId || !isChiefThread(thread)) return undefined;
  const { id, spaceId, userId, botId } = thread;
  return { id, spaceId, userId, botId };
}

/**
 * The compactor for a pass: it resolves the model on first use, as the requesting member and for
 * the thread's bot, as a compaction of the history always did. Absent when that member has left
 * or no model that can summarize is configured, and then only nodes that need no call get built.
 */
function compactorFor(
  deps: OptChatDeps,
  thread: SummarizedThread,
  requesterId: string | undefined,
): SummaryPorts["compact"] {
  const userId = requesterId ?? thread.userId;
  let compactor: Promise<ReturnType<typeof createNodeCompactor> | undefined> | undefined;
  const create = async () => {
    if (
      userId !== thread.userId &&
      !(await deps.prisma.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: thread.spaceId, userId } },
        select: { id: true },
      }))
    )
      return undefined;
    const { spaceId, botId } = thread;
    const model = await runAsTenant({ spaceId, userId }, () =>
      deps.resolveModel({ userId, spaceId, botId }),
    ).catch((error: unknown) => {
      // No model to summarize with is the pass's to carry on without, not to fail.
      getLogger().warn("optchat summaries have no model", { error, "thread.id": thread.id });
      return undefined;
    });
    // "scripted" means nothing is configured: it would echo canned text into the log.
    if (!model || model.provider === "scripted" || !deps.runtime.describe().capabilities.compaction)
      return undefined;
    return createNodeCompactor({
      prisma: deps.prisma,
      runtime: deps.runtime,
      thread,
      userId,
      model,
      ...(deps.secrets ? { secrets: deps.secrets } : {}),
    });
  };
  return async (request) => {
    compactor ??= create();
    return (await compactor)?.(request);
  };
}

/**
 * One pass over a thread's conversation log under its lease. A pass already running in another
 * process is not waited for: it finishes the work.
 */
export async function summarizePass(
  deps: OptChatDeps,
  threadId: string,
  options: SummaryOptions = {},
): Promise<PassOutcome> {
  const thread = await summarizedThread(deps.prisma, threadId);
  return thread ? passOver(deps, thread, options) : { status: "skipped" };
}

async function passOver(
  deps: OptChatDeps,
  thread: SummarizedThread,
  options: SummaryOptions,
): Promise<PassOutcome> {
  const threadId = thread.id;
  const deadline = options.deadline ?? Date.now() + OPTCHAT_PASS_TIMEOUT_MS;
  const ports: SummaryPorts = {
    store: prismaLogStore(deps.prisma, thread),
    compact: compactorFor(deps, thread, options.requesterId),
    ...(deps.secrets ? { secrets: deps.secrets } : {}),
  };
  try {
    return await withLease(
      deps.prisma,
      `optchat:${threadId}`,
      { ttlMs: LEASE_TTL_MS },
      async (lease) => ({
        status: "ran" as const,
        ...(await runSummaryPass(ports, thread, {
          deadline,
          signal: lease.signal,
          ...(options.leavesBeforeSeq === undefined
            ? {}
            : { leavesBeforeSeq: options.leavesBeforeSeq }),
        })),
      }),
    );
  } catch (error) {
    if (error instanceof LeaseHeldError) return { status: "held" };
    throw error;
  }
}

/** Keeps a thread's log tree and view current: one pass. */
export async function summarizeThreadLog(
  deps: OptChatDeps,
  threadId: string,
  options: SummaryOptions = {},
): Promise<PassOutcome> {
  return summarizePass(deps, threadId, options);
}

/**
 * Runs passes until every message before `beforeMessageSeq` has a built leaf, or the deadline
 * passes. A specialist still working is not waited for. When another process holds the thread's
 * lease, waits for its pass to build them, and takes the work over if it ends first.
 */
export async function ensureThreadLogSummarized(
  deps: OptChatDeps,
  threadId: string,
  options: SummaryOptions & { beforeMessageSeq: number; deadline: number },
): Promise<{ complete: boolean }> {
  const thread = await summarizedThread(deps.prisma, threadId);
  if (!thread) return { complete: true };
  const store = prismaLogStore(deps.prisma, thread);
  const done = async () => !(await leavesPendingBefore(store, options.beforeMessageSeq));
  while (!(await done())) {
    const remaining = options.deadline - Date.now();
    if (remaining <= 0) return { complete: false };
    // The turn reads only leaves before its own messages: merges wait for the post-run pass.
    const outcome = await summarizePass(deps, threadId, {
      ...options,
      leavesBeforeSeq: options.beforeMessageSeq,
    });
    if (outcome.status !== "held") return { complete: await done() };
    const found = await pollUntil(
      async () => ((await done()) ? ("complete" as const) : undefined),
      {
        intervalMs: WAIT_INTERVAL_MS,
        timeoutMs: Math.min(remaining, HELD_WAIT_MS),
        onTimeout: () => "retry" as const,
      },
    );
    if (found === "complete") return { complete: true };
  }
  return { complete: true };
}

/**
 * Queues the backup job to run now: for a caller that has no model access of its own. A thread
 * that has no log is left alone.
 */
export async function enqueueThreadLogSummary(
  deps: { prisma: PrismaClient; jobs: Pick<JobPublisher, "enqueue"> },
  threadId: string,
  requesterId?: string,
): Promise<void> {
  if (
    !(await bestEffort("check the conversation has a log", summarizedThread(deps.prisma, threadId)))
  )
    return;
  await bestEffort(
    "queue the conversation log summary",
    (async () => deps.jobs.enqueue(optchatSummarizeJob(threadId, requesterId)))(),
  );
}

/**
 * Starts keeping a thread's log current after a message or reply is committed: queues the backup
 * job, due once a pass has had its time, then runs a pass here at once. A pass that finishes all
 * the work cancels the job; one that fails moves it to now, and one that left work undone (a
 * deadline, a lost lease, a node a model call could not write) leaves it to run later.
 */
export async function requestThreadLogSummary(
  deps: OptChatDeps,
  threadId: string,
  requesterId?: string,
): Promise<void> {
  const thread = await bestEffort(
    "check the conversation has a log",
    summarizedThread(deps.prisma, threadId),
  );
  if (!thread) return;
  const backupAt = new Date(Date.now() + OPTCHAT_PASS_TIMEOUT_MS + BACKUP_MARGIN_MS);
  await bestEffort(
    "queue the conversation log summary",
    (async () => deps.jobs.enqueue(optchatSummarizeJob(threadId, requesterId, backupAt)))(),
  );
  const outcome = await bestEffort(
    "summarize the conversation log",
    passOver(deps, thread, requesterId ? { requesterId } : {}),
  );
  if (!outcome) {
    await enqueueThreadLogSummary(deps, threadId, requesterId);
    return;
  }
  if (outcome.status === "held" || (outcome.status === "ran" && !outcome.complete)) return;
  await bestEffort(
    "cancel the conversation log summary backup",
    (async () => deps.jobs.cancel(optchatSummarizeJobKey(threadId)))(),
  );
}
