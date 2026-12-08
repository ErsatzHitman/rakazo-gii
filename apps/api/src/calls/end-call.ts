import { settleCallRequest, wakeRun } from "@rakazo/adapters";
import type { Actor, MessageBlock } from "@rakazo/contracts";
import {
  CALL_CLIENT_NONCE_PREFIX,
  CALL_TRANSCRIPT_MAX_ENTRIES,
  callClientNonce,
} from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  isUniqueViolation,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { HANG_UP_PROMPT } from "../bots/hidden-turns.prompt.js";
import type { RouterDeps } from "../router.js";

/** One final turn of a live call, as the hang-up marker keeps it. */
export interface CallTranscriptEntry {
  role: "user" | "bot";
  text: string;
  at: string;
}

/** Deterministic nonce for a call's marker message. The unique (threadId, clientNonce)
 * index makes it the hang-up idempotency key, and the "call:" prefix lets clients derive
 * the marker's callId. User turns carry a uuid suffix, so they never collide. */
export function callMarkerClientNonce(callId: string): string {
  return `${CALL_CLIENT_NONCE_PREFIX}${callId}:marker`;
}

type CallCard = Extract<MessageBlock, { kind: "voice_call" }>;

/** The message that holds a live call's turns while its session is over and the call is not. */
function callStashClientNonce(callId: string): string {
  return `${CALL_CLIENT_NONCE_PREFIX}${callId}:stash`;
}

/** A call's turns in the order spoken, the newest `CALL_TRANSCRIPT_MAX_ENTRIES` kept. */
function mergeTranscripts(
  earlier: readonly CallTranscriptEntry[] | undefined,
  later: readonly CallTranscriptEntry[] | undefined,
): CallTranscriptEntry[] {
  return [...(earlier ?? []), ...(later ?? [])]
    .slice(-CALL_TRANSCRIPT_MAX_ENTRIES)
    .map(({ role, text, at }) => ({ role, text, at }));
}

async function findCard(
  tx: Prisma.TransactionClient,
  threadId: string,
  clientNonce: string,
  callId: string,
) {
  const message = await tx.message.findUnique({
    where: { threadId_clientNonce: { threadId, clientNonce } },
    select: { id: true, blocks: true },
  });
  if (!message) return undefined;
  const card = storedMessageBlocks(message).find(
    (block): block is CallCard => block.kind === "voice_call" && block.callId === callId,
  );
  return card ? { message, card } : undefined;
}

async function hasUserUtterance(tx: Prisma.TransactionClient, threadId: string, callId: string) {
  const utterance = await tx.message.findFirst({
    where: {
      threadId,
      role: "user",
      clientNonce: { startsWith: `${CALL_CLIENT_NONCE_PREFIX}${callId}:` },
    },
    select: { id: true },
  });
  return utterance !== null;
}

/** Replaces a call card with `card` (and renames its message when asked) and tells the thread. */
async function rewriteCard(
  tx: Prisma.TransactionClient,
  actor: Actor,
  target: { botId: string; threadId: string },
  marker: NonNullable<Awaited<ReturnType<typeof findCard>>>,
  card: CallCard,
  clientNonce?: string,
): Promise<number | undefined> {
  const changed = changeMessageBlocks(marker.message, (block) =>
    block === marker.card ? card : block,
  );
  if (!changed) return undefined;
  await tx.message.update({
    where: { id: marker.message.id },
    data: { blocks: changed.stored, ...(clientNonce ? { clientNonce } : {}) },
  });
  const event = await appendEventInTransaction(tx, {
    spaceId: actor.spaceId,
    threadId: target.threadId,
    botId: target.botId,
    type: "thread.message.updated",
    payload: {
      messageId: marker.message.id,
      role: "bot",
      blocks: changed.blocks,
      callId: marker.card.callId,
    },
  });
  return event.seq;
}

/**
 * Keeps what a live call said so far when its session ends and the client may resume it. The
 * turns go on a card of their own in the thread, without the hang-up (no wrap-up turn, no
 * `thread.call.ended`), and the call's real end turns that card into the marker and adds its own
 * turns after these. Another instance may run the resumed session, so they wait in the thread,
 * not in memory. A call that never reached a delegate, or that already hung up, keeps nothing.
 */
export async function stashCallTranscript(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string },
  input: { callId: string; transcript: readonly CallTranscriptEntry[] },
): Promise<void> {
  if (input.transcript.length === 0) return;
  const { botId, threadId } = target;
  const eventSeq = await deps.prisma.$transaction(async (tx) => {
    // Match endCall and clearThread: thread first, then messages.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    if (!(await hasUserUtterance(tx, threadId, input.callId))) return undefined;
    const marker = await findCard(tx, threadId, callMarkerClientNonce(input.callId), input.callId);
    if (marker) return undefined;
    const earlier = await findCard(tx, threadId, callStashClientNonce(input.callId), input.callId);
    if (earlier) {
      return rewriteCard(tx, actor, target, earlier, {
        ...earlier.card,
        transcript: mergeTranscripts(earlier.card.transcript, input.transcript),
      });
    }
    const blocks = [
      {
        kind: "voice_call" as const,
        callId: input.callId,
        title: "",
        farewell: "",
        transcript: mergeTranscripts(undefined, input.transcript),
      },
    ];
    const message = await createThreadMessageInTransaction(tx, {
      threadId,
      role: "bot",
      botId,
      blocks,
      clientNonce: callStashClientNonce(input.callId),
    });
    const created = await appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId,
      botId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks, callId: input.callId },
    });
    return created.seq;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (eventSeq !== undefined) await deps.events.notify(threadId, eventSeq);
}

/**
 * Adds a session's turns to a marker that was filed without them: another instance's hang-up won
 * the race, or the hang-up of a resumed call was filed before its session closed. Turns an earlier
 * session stashed and the marker did not take over join it first, and the stash goes. A marker
 * that already ends with the session's last turn is left alone, so repeating this changes nothing.
 */
export async function attachCallTranscript(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string },
  input: { callId: string; transcript: readonly CallTranscriptEntry[] },
): Promise<void> {
  const last = input.transcript.at(-1);
  if (!last) return;
  const { threadId } = target;
  const eventSeq = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    const marker = await findCard(tx, threadId, callMarkerClientNonce(input.callId), input.callId);
    if (!marker) return undefined;
    const stash = await findCard(tx, threadId, callStashClientNonce(input.callId), input.callId);
    const filed = marker.card.transcript ?? [];
    const lastFiled = filed.at(-1);
    const alreadyFiled =
      lastFiled?.role === last.role && lastFiled.text === last.text && lastFiled.at === last.at;
    if (alreadyFiled && !stash) return undefined;
    const earlier = mergeTranscripts(stash?.card.transcript, filed);
    const eventSeq = await rewriteCard(tx, actor, target, marker, {
      ...marker.card,
      transcript: alreadyFiled ? earlier : mergeTranscripts(earlier, input.transcript),
    });
    if (eventSeq !== undefined && stash) {
      await tx.message.delete({ where: { id: stash.message.id } });
    }
    return eventSeq;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (eventSeq !== undefined) await deps.events.notify(threadId, eventSeq);
}

/**
 * Files a call's hang-up: its card closes, and the bot gets one turn to say what it did. Safe to
 * repeat: the marker's nonce is unique per call, so a second hang-up, concurrent or not, changes
 * nothing. Turns an earlier session of the call stashed (`stashCallTranscript`) become the marker
 * and keep their place before this hang-up's. A call that produced no user message leaves no
 * marker and queues no turn. `runId` is set only when this call filed the hang-up.
 */
export async function endCall(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string },
  input: {
    callId: string;
    durationSeconds?: number;
    transcript?: readonly CallTranscriptEntry[];
  },
): Promise<{ runId?: string }> {
  const { botId, threadId } = target;
  // The bot's own call: its card keeps how long the user stayed on.
  await settleCallRequest(deps, {
    threadId,
    callId: input.callId,
    from: ["answered"],
    ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
  });
  const committed = await deps.prisma
    .$transaction(async (tx) => {
      // Match stashCallTranscript and clearThread: thread first, then messages.
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
      // A late provider hang-up is harmless when the call never produced a
      // user utterance; do not create a phantom marker or follow-up run.
      if (!(await hasUserUtterance(tx, threadId, input.callId))) return null;
      // The marker's deterministic nonce is the idempotency key: the unique
      // (threadId, clientNonce) index rejects a second hang-up, concurrent or not.
      const earlier = await findCard(
        tx,
        threadId,
        callStashClientNonce(input.callId),
        input.callId,
      );
      const transcript = mergeTranscripts(earlier?.card.transcript, input.transcript);
      const card: CallCard = {
        kind: "voice_call",
        callId: input.callId,
        title: earlier?.card.title ?? "",
        farewell: earlier?.card.farewell ?? "",
        ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
        ...(transcript.length > 0 ? { transcript } : {}),
      };
      let messageId: string;
      if (earlier) {
        messageId = earlier.message.id;
        await rewriteCard(tx, actor, target, earlier, card, callMarkerClientNonce(input.callId));
      } else {
        const message = await createThreadMessageInTransaction(tx, {
          threadId,
          role: "bot",
          botId,
          blocks: [card],
          clientNonce: callMarkerClientNonce(input.callId),
        });
        messageId = message.id;
        await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId,
          botId,
          type: "thread.message.created",
          payload: { messageId, role: "bot", blocks: [card], callId: input.callId },
        });
      }
      const task = await tx.task.create({
        data: {
          spaceId: actor.spaceId,
          botId,
          threadId,
          userId: actor.userId,
          prompt: HANG_UP_PROMPT,
          status: "queued",
        },
      });
      const run = await tx.run.create({
        data: {
          spaceId: actor.spaceId,
          botId,
          threadId,
          taskId: task.id,
          userId: actor.userId,
          status: "queued",
          trigger: "call_end",
          clientNonce: callClientNonce(input.callId),
        },
        select: { id: true },
      });
      const ended = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId,
        botId,
        type: "thread.call.ended",
        runId: run.id,
        payload: {
          botId,
          threadId,
          callId: input.callId,
          title: "",
          farewell: "",
          messageId,
        },
      });
      return { runId: run.id, eventSeq: ended.seq };
    }, THREAD_LOCK_TRANSACTION_OPTIONS)
    .catch((error) => {
      if (!isUniqueViolation(error)) throw error;
      return null;
    });
  if (!committed) return {};
  await deps.events.notify(threadId, committed.eventSeq);
  await wakeRun(deps.jobs, committed.runId);
  return { runId: committed.runId };
}
