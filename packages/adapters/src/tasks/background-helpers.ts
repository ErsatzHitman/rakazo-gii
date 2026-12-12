import type { MessageBlock } from "@rakazo/contracts";
import { canonicalPiProviderId } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  ASSIGNED_HELPER_NONCE_PREFIX,
  ASSIGNED_RESULT_NONCE_PREFIX,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  isApprovalAskBlock,
  isConversationalRun,
  isScheduledHelperRun,
  isScheduledLineage,
  NESTED_HELPER_NONCE_PREFIX,
  SCHEDULED_HELPER_NONCE_PREFIX,
  SCHEDULED_RESULT_NONCE_PREFIX,
  STOPPED_HELPER_RESULT,
} from "@rakazo/core";
import {
  appendEventInTransaction,
  assertRunCanWriteHistory,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  loadRunSourceAttachmentMessages,
  recordSpecialistProfileUse,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { withoutDeclinedModels } from "../models/model-ai-recipient.js";
import { resolveModelChoice } from "../models/model-choice.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  routineRunModelPin,
  validateBotModelChange,
} from "../models/model-selection.js";
import { enqueueThreadLogSummary } from "../optchat/summary-requests.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { fleetPrepareDeps } from "../runs/turn/run-model.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { listPiCatalog } from "../runtime/pi/models/pi-models.js";
import {
  helperResultText,
  MAX_PARALLEL_SUBAGENTS,
  MAX_SCHEDULED_SUBAGENTS,
  MAX_SCHEDULED_SUBAGENTS_PER_RUN,
} from "../runtime/pi/tools/pi-runtime-subagent.js";
import { loadSpecialistForRun } from "../specialists/specialist-run.js";
import { narrowRunTools } from "../specialists/specialist-run-tools.js";
import {
  backgroundHelperLimitNote,
  HELPER_MODEL_DECLINED,
  helperPrompt,
  NESTED_SPECIALIST_REQUIRED,
  resultPrompt,
  SCHEDULED_HELPER_LIMIT_NOTE,
  SPECIALIST_CHANGED,
  SUBAGENT_DELEGATION_UNAVAILABLE,
  specialistModelFallbackNote,
  specialistSkillsMissingNote,
  startedNote,
} from "./background-helpers.prompt.js";
import {
  nestedToolAllowed,
  scheduledHelperToolScope,
  scheduledResultToolScope,
} from "./scheduled-helpers.js";

const RESULT_LIMIT = 12_000;
const SCHEDULED_TRIGGER = "routine";

// Stop only settles a card, so it brings no job queue.
type HelperDeps = Pick<ExecutorDeps, "prisma"> & {
  events: Pick<ExecutorDeps["events"], "notify" | "publishSpaceChange">;
  jobs?: ExecutorDeps["jobs"];
};
type HelperBlock = Extract<MessageBlock, { kind: "subagent" }>;

const CHAT_HELPER_PREFIX = "background-helper:";

/** A saved conversational specialist gets one independent handoff. Its child has a distinct nonce. */
export function backgroundHelpersAllowed(run: {
  trigger: string;
  clientNonce?: string | null;
  specialistProfileId?: string | null;
}): boolean {
  if (isScheduledLineage(run)) return false;
  if (run.trigger === BACKGROUND_HELPER_TRIGGER)
    return Boolean(run.specialistProfileId && run.clientNonce?.startsWith(CHAT_HELPER_PREFIX));
  return (
    (run.trigger === SCHEDULED_TRIGGER && !run.specialistProfileId) ||
    isConversationalRun(run.trigger)
  );
}

/** A catalog provider id, including the stored Azure alias. Display labels are not ids. */
function isCatalogProviderId(provider: string): boolean {
  const canonical = canonicalPiProviderId(provider);
  return listPiCatalog().some((entry) => entry.provider === canonical);
}

/**
 * Resolve a caller-supplied pair before a helper exists. The model id is the query, and a
 * `provider/id` string matches the catalog. The provider filter is only a catalog id: a display
 * label would match no connection and then be returned unchanged.
 */
export async function resolveHelperModelPin(
  ctx: RunContext,
  modelProvider: string,
  modelId: string,
): Promise<{ provider: string; model: string } | { error: string }> {
  const prepared = await fleetPrepareDeps(ctx.deps, {
    userId: ctx.run.userId,
    spaceId: ctx.run.spaceId,
  });
  const deps = { prisma: prepared.prisma, ...prepared.modelChange };
  const scope = { userId: ctx.run.userId, spaceId: ctx.run.spaceId };
  const chosen = await resolveModelChoice(deps, scope, {
    model: modelId,
    ...(isCatalogProviderId(modelProvider) ? { provider: modelProvider } : {}),
  });
  if (!chosen.ok) return { error: chosen.error };
  const validated = await validateBotModelChange(deps, {
    ...scope,
    provider: chosen.provider,
    model: chosen.model,
  });
  if (!validated.ok) return { error: validated.error };
  if (!validated.provider || !validated.model) return { error: PINNED_PROVIDER_NOT_CONNECTED };
  const choice = { provider: validated.provider, modelId: validated.model };
  if (!(await withoutDeclinedModels(ctx.deps, scope, [choice])).length)
    return { error: HELPER_MODEL_DECLINED };
  return { provider: validated.provider, model: validated.model };
}

export async function startBackgroundHelper(
  ctx: RunContext,
  input: {
    /** Empty takes the saved specialist's name, or "helper". */
    name: string;
    task: string;
    instructions: string;
    /** The owner's own words for the turn that started this, or empty when there are none. */
    ownerRequest?: string;
    modelProvider: string;
    modelId: string;
    /** The name of a saved specialist to run, or empty for a one-off helper. */
    specialist?: string;
    /** Supplied only by the server dispatching an assignment, never by a tool call. */
    specialistProfileId?: string;
    /** A short public label. The task can contain private event or meeting context. */
    cardTask?: string;
    /** Keep the notification choice even if a one-shot routine is cleaned up before return. */
    notify?: boolean;
    executionId: string;
    effectKey: string;
  },
) {
  const { deps, run, runId, bot } = ctx;
  const scheduled = run.trigger === SCHEDULED_TRIGGER || run.trigger === "webhook";
  const assigned =
    scheduled &&
    Boolean(run.specialistProfileId) &&
    run.specialistProfileId === input.specialistProfileId;
  const nested = run.trigger === BACKGROUND_HELPER_TRIGGER;
  if (!assigned && (!backgroundHelpersAllowed(run) || input.specialistProfileId !== undefined)) {
    return {
      error: SUBAGENT_DELEGATION_UNAVAILABLE,
    };
  }
  if (
    nested &&
    (!input.specialist ||
      !run.sourceMessageId ||
      !ctx.source.conversationThreadId ||
      ctx.source.messagingChannelRun ||
      !ctx.tools.offered.some((tool) => tool.name === "run_subagent"))
  ) {
    return { error: NESTED_SPECIALIST_REQUIRED };
  }
  if (Boolean(input.modelProvider) !== Boolean(input.modelId)) {
    return { error: "model_provider and model_id must both be set" };
  }
  const target = input.specialistProfileId ? { id: input.specialistProfileId } : input.specialist;
  const saved = target
    ? await loadSpecialistForRun(deps.prisma, { spaceId: run.spaceId, userId: run.userId }, target)
    : undefined;
  if (saved && "error" in saved) return saved;
  const { profile } = saved ?? {};
  if (
    nested &&
    (!profile || profile.id === run.specialistProfileId || profile.userId !== run.userId)
  )
    return { error: NESTED_SPECIALIST_REQUIRED };
  const name = input.name || profile?.name || "helper";
  const notes: string[] = [];
  if (saved?.missingSkills.length) notes.push(specialistSkillsMissingNote(saved.missingSkills));
  // An assignment's explicit model and reasoning level apply to the whole occurrence.
  let modelPin = run.modelPinned ? routineRunModelPin(run) : {};
  // The call's own model wins over the saved one. A saved model that is no longer available does
  // not stop the specialist: it runs on the usual model and the Chief is told.
  const chosen =
    input.modelProvider && input.modelId
      ? { provider: input.modelProvider, id: input.modelId }
      : !(assigned && modelPin.modelPinned) && profile?.modelProvider && profile.modelId
        ? { provider: profile.modelProvider, id: profile.modelId }
        : undefined;
  if (chosen) {
    const resolved = await resolveHelperModelPin(ctx, chosen.provider, chosen.id);
    if (!("error" in resolved)) {
      modelPin = { modelProvider: resolved.provider, modelId: resolved.model, modelPinned: true };
    } else if (input.modelProvider && input.modelId) {
      return resolved;
    } else {
      notes.push(specialistModelFallbackNote(resolved.error));
    }
  }
  // A scheduled run's helper is limited in code: it only reads, from the tools its parent was
  // offered, and it is counted apart from the chat's helpers.
  const toolScope = scheduled
    ? scheduledHelperToolScope(ctx.tools.offered, profile?.toolScope ?? null)
    : nested
      ? narrowRunTools(ctx.tools.offered, profile?.toolScope ?? null, {
          allowed: nestedToolAllowed,
        }).map(({ name }) => name)
      : (profile?.toolScope ?? null);
  const started = {
    ok: true as const,
    name,
    note: startedNote(name, notes, { scheduled, nested }),
  };
  const card: HelperBlock = {
    kind: "subagent",
    agentId: input.executionId,
    name,
    task: assigned ? input.cardTask || name : input.task,
    status: "running",
  };
  // A nested specialist's approvals, progress and final answer belong in the Chief's chat.
  // Its parent has a private thread that may be idle by the time the child finishes.
  const thread = nested
    ? await deps.prisma.thread.findFirst({
        where: { id: ctx.source.conversationThreadId, spaceId: run.spaceId },
        select: { id: true, groupId: true },
      })
    : ctx.thread;
  if (!thread) return { error: SUBAGENT_DELEGATION_UNAVAILABLE };
  const committed = await deps.prisma.$transaction(async (tx) => {
    // Every start goes through this chat, so its lock makes the replay check and the cap exact
    // even when one turn starts several helpers at once.
    if (thread.groupId)
      await tx.$queryRaw`SELECT id FROM chat_groups WHERE id = ${thread.groupId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    if (
      nested &&
      !(await tx.message.findFirst({
        where: { id: run.sourceMessageId!, botId: bot.id, threadId: thread.id },
        select: { id: true },
      }))
    )
      return "removed" as const;
    // The cap belongs to the bot, including starts in different conversations.
    await tx.$queryRaw`SELECT id FROM bots WHERE id = ${bot.id} FOR UPDATE`;
    const noncePrefix = scheduled
      ? SCHEDULED_HELPER_NONCE_PREFIX
      : nested
        ? NESTED_HELPER_NONCE_PREFIX
        : CHAT_HELPER_PREFIX;
    const clientNonce = assigned
      ? `${ASSIGNED_HELPER_NONCE_PREFIX}${input.notify ? "" : "quiet:"}${input.effectKey}`
      : `${noncePrefix}${input.effectKey}`;
    if (
      await tx.run.findFirst({
        where: {
          spaceId: run.spaceId,
          ...(assigned
            ? { trigger: BACKGROUND_HELPER_TRIGGER, delegatedFromRunId: runId }
            : { clientNonce }),
        },
        select: { id: true },
      })
    )
      return null;
    const scheduledNonce = { clientNonce: { startsWith: SCHEDULED_HELPER_NONCE_PREFIX } };
    const active = {
      botId: bot.id,
      trigger: BACKGROUND_HELPER_TRIGGER,
      status: { in: [...ACTIVE_RUN_STATUSES] },
    };
    // The two kinds never count each other, so scheduled work cannot take the chat's slots and
    // the chat cannot hold scheduled work up. A refused start leaves nothing behind to wait.
    if (scheduled && !assigned) {
      const [running, startedByRun] = await Promise.all([
        tx.run.count({
          where: {
            ...active,
            ...scheduledNonce,
            NOT: { clientNonce: { startsWith: ASSIGNED_HELPER_NONCE_PREFIX } },
          },
        }),
        tx.run.count({
          where: { trigger: BACKGROUND_HELPER_TRIGGER, delegatedFromRunId: runId },
        }),
      ]);
      if (running >= MAX_SCHEDULED_SUBAGENTS || startedByRun >= MAX_SCHEDULED_SUBAGENTS_PER_RUN)
        return "scheduled_full" as const;
    } else if (!scheduled) {
      // A null nonce is a chat helper too, which NOT alone would leave out.
      const running = await tx.run.count({
        where: { ...active, OR: [{ clientNonce: null }, { NOT: scheduledNonce }] },
      });
      if (running >= MAX_PARALLEL_SUBAGENTS) return "full" as const;
    }
    // Counts the use of the version this run reads, and refuses when it changed since.
    if (
      profile &&
      !(await recordSpecialistProfileUse(tx, {
        spaceId: run.spaceId,
        id: profile.id,
        version: profile.version,
      }))
    )
      return "changed" as const;
    // Only this turn's live worker may start one, but the card is not part of the turn: a turn
    // ending settles its own helper cards as stopped, while this helper keeps working.
    await assertRunCanWriteHistory(tx, runId, { lease: runLeaseFor(deps, runId) });
    const message = await createThreadMessageInTransaction(tx, {
      threadId: thread.id,
      role: "bot",
      blocks: [card],
      botId: bot.id,
      markUnread: false,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: thread.id,
      botId: bot.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [card] },
    });
    // The helper's own thread: no chat list shows it, nothing sent to the bot waits behind the
    // helper, and it goes when the bot is deleted.
    const helperThread = await tx.thread.create({
      data: { spaceId: run.spaceId, userId: run.userId, helperBotId: bot.id },
      select: { id: true },
    });
    const task = await tx.task.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        userId: run.userId,
        prompt: helperPrompt({
          name,
          task: input.task,
          instructions: input.instructions,
          scheduled,
          nested,
          ownerRequest: input.ownerRequest ?? "",
          ...(saved
            ? {
                specialist: {
                  name: saved.profile.name,
                  instructions: saved.profile.instructions,
                  skills: saved.skills,
                },
              }
            : {}),
        }),
        status: "queued",
      },
    });
    const helperRun = await tx.run.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        taskId: task.id,
        userId: run.userId,
        status: "queued",
        trigger: BACKGROUND_HELPER_TRIGGER,
        sourceMessageId: message.id,
        delegatedFromRunId: runId,
        clientNonce,
        ...modelPin,
        ...(profile
          ? {
              specialistProfileId: profile.id,
              specialistProfileVersion: profile.version,
            }
          : {}),
        ...(toolScope ? { specialistToolScope: toolScope } : {}),
      },
      select: { id: true },
    });
    // The originating user's files remain available even when the parent never booted
    // its computer. Keep the input on the helper's own history for restart and approval resume.
    const sources = nested
      ? await tx.message.findMany({
          where: { threadId: ctx.thread.id, runId, role: "user", authorUserId: run.userId },
          select: { id: true, blocks: true },
          orderBy: { seq: "asc" },
        })
      : await loadRunSourceAttachmentMessages(tx, {
          threadId: thread.id,
          runId,
          sourceMessageId: run.sourceMessageId,
        });
    const attachments = sources.flatMap((source) =>
      storedMessageBlocks(source).filter(
        (block) => block.kind === "file" || block.kind === "image",
      ),
    );
    if (attachments.length) {
      const input = await createThreadMessageInTransaction(tx, {
        threadId: helperThread.id,
        role: "user",
        authorUserId: run.userId,
        botId: bot.id,
        runId: helperRun.id,
        blocks: attachments,
        markUnread: false,
      });
      await appendEventInTransaction(tx, {
        spaceId: run.spaceId,
        threadId: helperThread.id,
        botId: bot.id,
        runId: helperRun.id,
        type: "thread.message.created",
        payload: { messageId: input.id, role: "user", blocks: attachments },
      });
    }
    return { eventSeq: event.seq, helperRunId: helperRun.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (committed === "full") {
    return {
      error: backgroundHelperLimitNote(MAX_PARALLEL_SUBAGENTS),
    };
  }
  if (committed === "scheduled_full") return { error: SCHEDULED_HELPER_LIMIT_NOTE };
  if (committed === "removed") return { error: SUBAGENT_DELEGATION_UNAVAILABLE };
  if (committed === "changed") return { error: SPECIALIST_CHANGED };
  if (!committed) return started;
  await Promise.all([
    wakeRun(deps.jobs, committed.helperRunId),
    deps.events.notify(thread.id, committed.eventSeq),
    deps.events.publishSpaceChange?.(run.spaceId, "specialists"),
  ]);
  return started;
}

/**
 * Settle a finished helper's card and bring its result back to the chat that started it as a
 * new turn. Each helper returns once; a helper the user stopped only settles its card.
 */
export async function returnHelperOutcome(
  deps: HelperDeps,
  run: {
    id: string;
    spaceId: string;
    botId: string;
    userId: string;
    sourceMessageId?: string | null;
  },
  outcome: { status: "completed" | "failed" | "stopped"; text: string },
) {
  // The card's chat, read first so the lock below can come before any other row.
  const source = run.sourceMessageId
    ? await deps.prisma.message.findUnique({
        where: { id: run.sourceMessageId },
        select: { threadId: true },
      })
    : null;
  const committed = await deps.prisma.$transaction(async (tx) => {
    // Same lock order as clearing chat (and the cloud-agent wake): thread first.
    if (source) await tx.$queryRaw`SELECT id FROM threads WHERE id = ${source.threadId} FOR UPDATE`;
    const claimed = await tx.run.updateMany({
      where: {
        id: run.id,
        trigger: BACKGROUND_HELPER_TRIGGER,
        status: { in: ["completed", "failed", "cancelled"] },
        botOutcomeReturnedAt: null,
      },
      data: { botOutcomeReturnedAt: new Date() },
    });
    if (claimed.count !== 1 || !source || !run.sourceMessageId) return null;
    const card = await tx.message.findFirst({
      where: { id: run.sourceMessageId, threadId: source.threadId },
      select: {
        id: true,
        threadId: true,
        blocks: true,
        createdAt: true,
        thread: {
          select: {
            group: {
              select: {
                archivedAt: true,
                members: { where: { botId: run.botId }, select: { botId: true } },
              },
            },
          },
        },
      },
    });
    const blocks = card ? storedMessageBlocks(card) : [];
    const helper = blocks.find((block): block is HelperBlock => block.kind === "subagent");
    // The chat was cleared since: nothing is left to settle or answer.
    if (!card || !helper) return null;
    if (outcome.status !== "completed") {
      const requests = await tx.message.findMany({
        where: { threadId: card.threadId, runId: run.id, role: "bot" },
        select: { id: true, blocks: true },
      });
      for (const request of requests) {
        const denied = changeMessageBlocks(request, (block) =>
          block.kind === "ask" && isApprovalAskBlock(block) && block.status !== "answered"
            ? { ...block, status: "answered" as const, answer: "deny" }
            : block,
        );
        if (!denied) continue;
        await tx.message.update({
          where: { id: request.id },
          data: { blocks: denied.stored },
        });
        await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: card.threadId,
          botId: run.botId,
          type: "thread.message.updated",
          runId: run.id,
          allowCancelledRun: true,
          payload: { messageId: request.id, role: "bot", blocks: denied.blocks },
        });
      }
    }
    // A run that failed or was stopped keeps no report: a late one cannot turn it into a success.
    const report = outcome.status === "completed" ? helper.report : undefined;
    const reportedFailure = report?.state === "failed";
    const result =
      outcome.status === "stopped"
        ? STOPPED_HELPER_RESULT
        : helperResultText(
            outcome.text.trim() || report?.summary || "done.",
            undefined,
            RESULT_LIMIT,
          );
    const settled: HelperBlock = {
      ...helper,
      status: outcome.status === "completed" && !reportedFailure ? "completed" : "failed",
      progress: undefined,
      result,
      report,
    };
    const next = changeMessageBlocks(card, (block) => (block === helper ? settled : block));
    if (!next) return null;
    const nextBlocks = next.blocks;
    await tx.message.update({ where: { id: card.id }, data: { blocks: next.stored } });
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: card.threadId,
      botId: run.botId,
      type: "thread.message.updated",
      payload: { messageId: card.id, role: "bot", blocks: nextBlocks },
    });
    // An optional helper supplements a routine's own output. An assigned specialist owns the
    // entire job, so the Chief also needs to hear when the specialist could not finish.
    const helperRun = await tx.run.findUnique({
      where: { id: run.id },
      select: { clientNonce: true, delegatedFromRunId: true },
    });
    const scheduled = Boolean(helperRun && isScheduledHelperRun(helperRun));
    const assigned = helperRun?.clientNonce?.startsWith(ASSIGNED_HELPER_NONCE_PREFIX) === true;
    // A dropped report ends silently unless the Chief may be holding its answer for this helper:
    // another helper's result reached it while this one worked. A scheduled run holds nothing back.
    const silentDrop =
      report?.state === "dropped" &&
      (scheduled ||
        !(await tx.run.findFirst({
          where: {
            threadId: card.threadId,
            trigger: HELPER_RESULT_TRIGGER,
            createdAt: { gt: card.createdAt },
          },
          select: { id: true },
        })));
    // A stopped helper and a silent drop only settle the card: the Chief hears nothing.
    if (
      outcome.status === "stopped" ||
      silentDrop ||
      (scheduled && !assigned && settled.status !== "completed") ||
      (card.thread?.group && (card.thread.group.archivedAt || !card.thread.group.members.length))
    )
      return { threadId: card.threadId, eventSeq: event.seq };
    // Like the cloud-agent wake: only for a person still in the space and a bot still active
    // there. In a shared space that bot may be another member's; the turn runs as this person.
    const [member, bot] = await Promise.all([
      tx.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
        select: { id: true },
      }),
      tx.bot.findFirst({
        where: { id: run.botId, spaceId: run.spaceId, archivedAt: null },
        select: { id: true },
      }),
    ]);
    if (!member || !bot) return { threadId: card.threadId, eventSeq: event.seq };
    // The report's follow-up may do no more than the scheduled run could, and a daily check-in's
    // may only ask. A parent that is gone or unreadable gives the narrowest scope.
    const nested = helperRun?.clientNonce?.startsWith(NESTED_HELPER_NONCE_PREFIX);
    const parent =
      (scheduled || nested) && helperRun?.delegatedFromRunId
        ? await tx.run.findUnique({
            where: {
              id: helperRun.delegatedFromRunId,
              spaceId: run.spaceId,
              botId: run.botId,
              userId: run.userId,
            },
            select: {
              id: true,
              clientNonce: true,
              specialistToolScope: true,
              status: true,
              modelPinned: true,
              modelProvider: true,
              modelId: true,
              thinkingLevel: true,
            },
          })
        : null;
    if (parent?.status === "cancelled" || ((assigned || nested) && !parent))
      return { threadId: card.threadId, eventSeq: event.seq };
    const resultScope = scheduled ? (parent ? scheduledResultToolScope(parent) : []) : null;
    const task = await tx.task.create({
      data: {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: card.threadId,
        userId: run.userId,
        prompt: resultPrompt(
          helper.name,
          settled.status === "completed" ? "completed" : "failed",
          result,
          { scheduled, assigned, report },
        ),
        status: "queued",
      },
    });
    const quiet = helperRun?.clientNonce?.startsWith(`${ASSIGNED_HELPER_NONCE_PREFIX}quiet:`);
    const resultPrefix = assigned
      ? `${ASSIGNED_RESULT_NONCE_PREFIX}${quiet ? "quiet:" : ""}`
      : scheduled
        ? SCHEDULED_RESULT_NONCE_PREFIX
        : "helper-result:";
    const wake = await tx.run.create({
      data: {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: card.threadId,
        taskId: task.id,
        userId: run.userId,
        status: "queued",
        trigger: HELPER_RESULT_TRIGGER,
        delegatedFromRunId: run.id,
        clientNonce: `${resultPrefix}${run.id}`,
        ...(assigned && parent?.modelPinned ? routineRunModelPin(parent) : {}),
        ...(resultScope ? { specialistToolScope: resultScope } : {}),
      },
      select: { id: true },
    });
    const replies = await tx.message.findMany({
      where: { runId: run.id, role: "bot" },
      orderBy: { seq: "asc" },
      select: { id: true, blocks: true },
    });
    const attachments = replies.flatMap((reply) =>
      storedMessageBlocks(reply).filter((block) => block.kind === "file" || block.kind === "image"),
    );
    let eventSeq = event.seq;
    if (attachments.length) {
      const attached = await createThreadMessageInTransaction(tx, {
        threadId: card.threadId,
        botId: run.botId,
        role: "bot",
        runId: wake.id,
        blocks: attachments,
      });
      eventSeq = (
        await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: card.threadId,
          botId: run.botId,
          runId: wake.id,
          type: "thread.message.created",
          payload: { messageId: attached.id, role: "bot", blocks: attachments },
        })
      ).seq;
    }
    return { threadId: card.threadId, eventSeq, wakeRunId: wake.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (!committed) return;
  await Promise.all([
    committed.wakeRunId && deps.jobs && wakeRun(deps.jobs, committed.wakeRunId),
    deps.events.notify(committed.threadId, committed.eventSeq),
    deps.events.publishSpaceChange?.(run.spaceId, "specialists"),
  ]);
  if (deps.jobs)
    await enqueueThreadLogSummary(
      { prisma: deps.prisma, jobs: deps.jobs },
      committed.threadId,
      run.userId,
    );
}

/**
 * Keep what a running helper reported on its card, for returnHelperOutcome to read when the run
 * ends. The last report wins. A card that already settled keeps the result it was given.
 */
export async function recordHelperReport(
  deps: Pick<ExecutorDeps, "prisma">,
  run: { sourceMessageId?: string | null },
  report: NonNullable<HelperBlock["report"]>,
): Promise<boolean> {
  if (!run.sourceMessageId) return false;
  const source = await deps.prisma.message.findUnique({
    where: { id: run.sourceMessageId },
    select: { threadId: true },
  });
  if (!source) return false;
  return deps.prisma.$transaction(async (tx) => {
    // Same lock order as returnHelperOutcome: thread first.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${source.threadId} FOR UPDATE`;
    const card = await tx.message.findFirst({
      where: { id: run.sourceMessageId!, threadId: source.threadId },
      select: { id: true, blocks: true },
    });
    if (!card) return false;
    const next = changeMessageBlocks(card, (block) =>
      block.kind === "subagent" && block.status === "running" ? { ...block, report } : block,
    );
    if (!next) return false;
    await tx.message.update({ where: { id: card.id }, data: { blocks: next.stored } });
    return true;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
}
