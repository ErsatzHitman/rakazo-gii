import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { redactSecrets } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { isChiefThread } from "../../optchat/chief-thread.js";
import type { OptChatDeps } from "../../optchat/summary-requests.js";
import { renderTurnView } from "../../optchat/turn-view.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { resolveRunModel } from "../turn/run-model.js";
import type { OptChatRole } from "./run-optchat.prompt.js";

/** The one history entry of a run that remembers its conversation as a view. */
export function optchatViewId(threadId: string): string {
  return `optchat-view:${threadId}`;
}

/**
 * What a run replays of the conversation before its turn: the view as one pinned message, or
 * nothing while the conversation has no lines. No earlier turn is replayed beside it.
 */
export function optchatHistory(
  threadId: string,
  view: string | undefined,
  secrets: readonly string[],
): AgentRunRequest["history"] {
  return view
    ? [
        {
          id: optchatViewId(threadId),
          role: "user",
          content: redactSecrets(view, secrets),
          pinned: true,
        },
      ]
    : [];
}

/** A run that remembers its conversation as a view of the thread's log. */
export type OptChatRun = {
  role: OptChatRole;
  /** The conversation whose log it remembers: its own chat, or its parent's for a specialist. */
  threadId: string;
  /** For a specialist: the card in that conversation that started it, where its view ends. */
  cardMessageId?: string;
};

/** Turns that are a member talking to the bot, or the answer to what it delegated for them. */
const OWNER_CONVERSATION_TRIGGERS: ReadonlySet<string> = new Set(["user", "call_end", "follow_up"]);

/**
 * Whether a run remembers its conversation as a view, and whose log it reads. The log holds what
 * every member of the conversation reads, so a turn by any member of the space gets one:
 * - a member's turns in the Chief of Staff's own thread, or the specialists and results they
 *   started, whoever of the space that member is;
 * - never a connected chat's turns, a run for someone else, a routine, a webhook, a creation
 *   intro or any other bot's thread: each reads less of the thread than the view would tell, and
 *   keeps replaying its own messages (see runHistoryReach and threadContextForRun).
 */
export function optchatRunOf(input: {
  run: { trigger: string; botId: string; sourceMessageId: string | null };
  /** The run itself, or the run that started it when it is a specialist or the result of one. */
  conversationRun: { trigger: string };
  /** Whether a follow-up's source message is the user's own. */
  followUpFromUser: boolean;
  conversationThread: {
    id: string;
    botId: string | null;
    bot: { kind: string | null } | null;
    groupId: string | null;
    externalConversationId: string | null;
  };
  /** False for a connected chat's turn and a run whose origin no longer authorizes it. */
  readsAppConversation: boolean;
}): OptChatRun | undefined {
  const { run, conversationRun, conversationThread } = input;
  const ownerConversation =
    OWNER_CONVERSATION_TRIGGERS.has(conversationRun.trigger) &&
    (conversationRun.trigger !== "follow_up" || input.followUpFromUser);
  if (
    !input.readsAppConversation ||
    !ownerConversation ||
    !isChiefThread(conversationThread) ||
    conversationThread.botId !== run.botId ||
    conversationThread.groupId ||
    conversationThread.externalConversationId
  )
    return undefined;
  if (run.trigger !== "helper") return { role: "chief", threadId: conversationThread.id };
  return run.sourceMessageId
    ? { role: "specialist", threadId: conversationThread.id, cardMessageId: run.sourceMessageId }
    : undefined;
}

/** What summarizing a conversation's log needs, as the run has it. */
export function optchatDepsOf(hold: RunHold): OptChatDeps {
  const { deps } = hold;
  return {
    prisma: deps.prisma,
    runtime: deps.runtime,
    jobs: deps.jobs,
    resolveModel: (scope) => resolveRunModel(deps, scope),
    secrets: [...deps.secrets, ...hold.secrets],
  };
}

type TurnMessage = {
  id: string;
  seq: number;
  steeringMessages: readonly unknown[];
};

/**
 * Where a turn's own messages start in the conversation: the messages from this `seq` on are not
 * in its view, and come whole in its prompt instead. A turn started by a message starts at it,
 * and one started by nothing (a specialist's result) at the end of the chat. Messages waiting for
 * their own run are never in a view. A reply written after this turn's message by a run that was
 * still going when it was sent, which a continuation answers, belongs in the view, so the view
 * then goes up to the end of the chat and shows the turn's message too.
 */
export async function ownTurnStartSeq(
  prisma: PrismaClient,
  turn: { runId: string; sourceMessageId: string | null; nextMessageSeq: number },
  recent: readonly TurnMessage[],
): Promise<number> {
  const waiting = recent.filter((message) => message.steeringMessages.length > 0);
  const firstWaiting = Math.min(...waiting.map((message) => message.seq), turn.nextMessageSeq);
  const source = recent.find((message) => message.id === turn.sourceMessageId);
  if (!source) return Math.min(turn.nextMessageSeq, firstWaiting);
  const later = recent.filter(
    (message) => message.seq > source.seq && message.steeringMessages.length === 0,
  );
  const joined = later.length
    ? new Set(
        (
          await prisma.steeringMessage.findMany({
            where: { runId: turn.runId, messageId: { in: later.map(({ id }) => id) } },
            select: { messageId: true },
          })
        ).map(({ messageId }) => messageId),
      )
    : new Set<string>();
  const answeredBeforeUs = later.some((message) => !joined.has(message.id));
  return Math.min(answeredBeforeUs ? turn.nextMessageSeq : source.seq, firstWaiting);
}

export type OptChatTurnView = {
  /** The `<chat>` block, or undefined while the conversation has no lines. */
  text: string | undefined;
  /** For a specialist: where its readable log ends, by leaf index and by message sequence. */
  limit: { leaf: number; seq: number } | undefined;
};

/** The view a run reads at its start. Waits, within a bound, for earlier messages to be summarized. */
export async function loadOptChatView(
  hold: RunHold,
  optchat: OptChatRun,
  where: { messages: readonly TurnMessage[]; nextMessageSeq: number },
): Promise<OptChatTurnView> {
  const { deps, run } = hold;
  const card = optchat.cardMessageId
    ? await deps.prisma.message.findFirst({
        where: { id: optchat.cardMessageId, threadId: optchat.threadId },
        select: { seq: true },
      })
    : null;
  // A specialist whose card is gone has nothing to remember the conversation by.
  if (optchat.cardMessageId && !card) return { text: undefined, limit: { leaf: 0, seq: 0 } };
  const beforeMessageSeq =
    card?.seq ??
    (await ownTurnStartSeq(
      deps.prisma,
      { runId: run.id, sourceMessageId: run.sourceMessageId, nextMessageSeq: where.nextMessageSeq },
      where.messages,
    ));
  const view = await renderTurnView(optchatDepsOf(hold), optchat.threadId, {
    beforeMessageSeq,
    requesterId: run.userId,
  });
  return {
    text: view.text,
    limit: card ? { leaf: view.boundaryLeaf, seq: beforeMessageSeq } : undefined,
  };
}
