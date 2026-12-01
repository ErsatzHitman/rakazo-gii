import { CHIEF_KIND } from "@rakazo/db";

/** What tells a thread is the Chief of Staff's own. */
export const CHIEF_THREAD_SELECT = { botId: true, bot: { select: { kind: true } } } as const;

/**
 * Whether a thread is the Chief of Staff's own conversation, the one thread whose runs read a view
 * of its log and the one whose log is summarized: every member of the space can read it, whoever
 * started a turn. Other bots' threads are never summarized.
 */
export function isChiefThread(thread: {
  botId: string | null;
  bot?: { kind: string | null } | null;
}): boolean {
  return thread.botId !== null && thread.bot?.kind === CHIEF_KIND;
}
