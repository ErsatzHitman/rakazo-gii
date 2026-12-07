import { sitesInText } from "../../primitives/egress.js";
import { sliceWellFormed } from "../../primitives/utf8.js";
import { textDigest } from "../call-nonce.js";
import type { CallThread } from "../call-session.js";
import { callTurn } from "../call-session.js";

export type DelegateAction =
  | { kind: "send"; text: string }
  | { kind: "follow_up"; text: string }
  | { kind: "answer"; messageId: string; runId: string; answer: string }
  | { kind: "needs_screen"; reason: "approval" | "secret" };

/** The longest message a delegate stores; a spoken turn is far shorter. */
export const DELEGATE_MESSAGE_MAX_CHARS = 4000;

const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** callTurn over the server snapshot, mapped to what the server does. */
export function delegateAction(thread: CallThread | null, text: string): DelegateAction {
  const turn = callTurn(thread, text);
  switch (turn.kind) {
    case "enter_code":
      return { kind: "needs_screen", reason: "secret" };
    case "approve_on_screen":
      return { kind: "needs_screen", reason: "approval" };
    case "answer":
      return { kind: "answer", messageId: turn.messageId, runId: turn.runId, answer: turn.answer };
    case "follow_up":
      return { kind: "follow_up", text };
    case "send":
      return { kind: "send", text };
  }
}

/**
 * The stored message text: the server-held final transcript, which is what the person said. The
 * model's request is only a checked fallback, and a site it names that the person never did is
 * refused, so a narrated page cannot make the model fetch one. undefined = refuse (needs_user).
 */
export function delegateMessageText(input: {
  transcript?: string;
  request: string;
  ownerTexts: readonly string[];
}): string | undefined {
  const transcript = input.transcript?.trim();
  if (transcript) return capped(transcript);
  const request = input.request.trim();
  if (!request) return undefined;
  const named = new Set(input.ownerTexts.flatMap((text) => [...sitesInText(text)]));
  for (const site of sitesInText(request)) if (!named.has(site)) return undefined;
  return capped(request);
}

/** `d-<taskId>`, or `d-<hash>` when taskId is not /^[A-Za-z0-9_-]{1,64}$/ (a ":" can never appear). */
export function delegateNonceSuffix(taskId: string): string {
  return TASK_ID.test(taskId) ? `d-${taskId}` : `d-${textDigest(taskId)}`;
}

function capped(text: string): string {
  return text.length > DELEGATE_MESSAGE_MAX_CHARS
    ? sliceWellFormed(text, DELEGATE_MESSAGE_MAX_CHARS)
    : text;
}
