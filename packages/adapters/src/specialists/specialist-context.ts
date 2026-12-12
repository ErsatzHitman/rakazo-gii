import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import type { Message, Run, Thread } from "@rakazo/db";
import { mayBeChannelMessage } from "@rakazo/db";
import { isStrategicInitiativeRun } from "../routines/strategic-run.js";

/** The conversation resolved by loadRunOrigin, never the helper's own thread or task text. */
export type SpecialistOrigin = Pick<Run, "trigger" | "clientNonce" | "userId" | "botId"> & {
  thread: Pick<Thread, "id" | "botId" | "groupId" | "externalConversationId">;
  sourceMessage: Pick<Message, "id" | "role" | "threadId" | "blocks" | "authorUserId"> | null;
};

/** A specialist can inherit private reads only from the owner's own app request or routine. */
export function specialistReadOrigin(
  trigger: string,
  ownerId: string,
  origin: SpecialistOrigin | null | undefined,
) {
  if (
    trigger !== BACKGROUND_HELPER_TRIGGER ||
    !origin ||
    origin.userId !== ownerId ||
    origin.thread.botId !== origin.botId ||
    origin.thread.groupId ||
    origin.thread.externalConversationId
  )
    return null;
  if (origin.trigger === "routine") return isStrategicInitiativeRun(origin) ? null : origin;
  const source = origin.sourceMessage;
  return (origin.trigger === "user" || origin.trigger === "follow_up") &&
    source?.role === "user" &&
    source.authorUserId === ownerId &&
    source.threadId === origin.thread.id &&
    !mayBeChannelMessage(source)
    ? origin
    : null;
}
