/** Model-facing reasons for a built-in tool this run was not offered, by why it was dropped. */
export function groupMessageBotUnavailableReason(handoffOffered: boolean): string {
  return handoffOffered
    ? "message_bot is not available in group threads. Use handoff_to_bot with the group_id and the member's bot_id instead."
    : "message_bot is not available in group threads.";
}

export function createdRunToolUnavailableReason(name: string): string {
  return `${name} is not available until the user says what this bot is for. Use ask_user.`;
}

export function backgroundRunToolUnavailableReason(
  name: string,
  ticketCommentOffered: boolean,
): string {
  return ticketCommentOffered
    ? `${name} is not available in a background run. Report through ticket_comment instead.`
    : `${name} is not available in a background run.`;
}

export function disabledBuiltinToolUnavailableReason(name: string): string {
  return `${name} is turned off for this bot.`;
}

export function officeNotesUnavailableReason(name: string): string {
  return `${name} is not available in this run. Notes are kept only in your own chat and routines, and only when nobody else can read the Space or its organization.`;
}

export function mailTasksUnavailableReason(name: string): string {
  return `${name} is only available in the owner's morning briefing.`;
}

export function routineRunToolUnavailableReason(name: string): string {
  return `${name} is not available in routine runs.`;
}
