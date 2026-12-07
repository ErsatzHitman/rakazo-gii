import { settleCallRequest, wakeRun } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { CALL_CLIENT_NONCE_PREFIX, callClientNonce } from "@rakazo/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  isUniqueViolation,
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

/**
 * Files a call's hang-up: its card closes, and the bot gets one turn to say what it did. Safe to
 * repeat: the marker's nonce is unique per call, so a second hang-up, concurrent or not, changes
 * nothing. A call that produced no user message leaves no marker and queues no turn. `runId` is
 * set only when this call filed the hang-up.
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
  const blocks = [
    {
      kind: "voice_call" as const,
      callId: input.callId,
      title: "",
      farewell: "",
      ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
      ...(input.transcript?.length
        ? { transcript: input.transcript.map(({ role, text, at }) => ({ role, text, at })) }
        : {}),
    },
  ];
  const committed = await deps.prisma
    .$transaction(async (tx) => {
      // A late provider hang-up is harmless when the call never produced a
      // user utterance; do not create a phantom marker or follow-up run.
      const userUtterance = await tx.message.findFirst({
        where: {
          threadId,
          role: "user",
          clientNonce: { startsWith: `${CALL_CLIENT_NONCE_PREFIX}${input.callId}:` },
        },
        select: { id: true },
      });
      if (!userUtterance) return null;
      // The marker's deterministic nonce is the idempotency key: the unique
      // (threadId, clientNonce) index rejects a second hang-up, concurrent or not.
      const message = await createThreadMessageInTransaction(tx, {
        threadId,
        role: "bot",
        botId,
        blocks,
        clientNonce: callMarkerClientNonce(input.callId),
      });
      await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId,
        botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: "bot", blocks, callId: input.callId },
      });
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
          messageId: message.id,
        },
      });
      return { runId: run.id, eventSeq: ended.seq };
    })
    .catch((error) => {
      if (!isUniqueViolation(error)) throw error;
      return null;
    });
  if (!committed) return {};
  await deps.events.notify(threadId, committed.eventSeq);
  await wakeRun(deps.jobs, committed.runId);
  return { runId: committed.runId };
}
