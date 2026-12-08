import { createHash } from "node:crypto";

/**
 * What the model sees of a message id: a mailbox id is long and easy to copy wrongly, so the
 * briefing note and the tool use a short handle that both derive from it.
 */
export const mailTaskHandle = (messageId: string): string =>
  createHash("sha256").update(messageId).digest("base64url").slice(0, 10);
