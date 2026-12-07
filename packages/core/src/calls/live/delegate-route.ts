// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { CallThread } from "../call-session.js";

export type DelegateAction =
  | { kind: "send"; text: string }
  | { kind: "follow_up"; text: string }
  | { kind: "answer"; messageId: string; runId: string; answer: string }
  | { kind: "needs_screen"; reason: "approval" | "secret" };

/** callTurn over the server snapshot, mapped to what the server does. */
export function delegateAction(_thread: CallThread | null, text: string): DelegateAction {
  return { kind: "send", text };
}

/** The stored message text: the server-held final transcript; the model's request only as a checked fallback. undefined = refuse (needs_user). */
export function delegateMessageText(input: {
  transcript?: string;
  request: string;
  ownerTexts: readonly string[];
}): string | undefined {
  return input.transcript?.trim() || undefined;
}

/** `d-<taskId>`, or `d-<hash>` when taskId is not /^[A-Za-z0-9_-]{1,64}$/ (a ":" can never appear). */
export function delegateNonceSuffix(taskId: string): string {
  return `d-${taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 62)}`;
}
