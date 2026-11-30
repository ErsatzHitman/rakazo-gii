import type { SearchHit } from "@rakazo/contracts";

/**
 * Message id to open, if the hit is a row inside the conversation.
 * A conversation hit is the conversation itself and opens on the newest message.
 */
export function searchHitMessageId(hit: SearchHit): string | undefined {
  if (hit.kind === "conversation") return undefined;
  return hit.messageId;
}

export function mobileSearchDestination(hit: SearchHit):
  | {
      pathname: "/routine";
      params: { botId: string; botName: string; routineId: string };
    }
  | {
      pathname: "/";
      params: { messageId?: string };
    } {
  if (hit.routineId) {
    return {
      pathname: "/routine",
      params: { botId: hit.botId!, botName: hit.botName!, routineId: hit.routineId },
    };
  }
  const messageId = searchHitMessageId(hit);
  return { pathname: "/", params: messageId ? { messageId } : {} };
}
