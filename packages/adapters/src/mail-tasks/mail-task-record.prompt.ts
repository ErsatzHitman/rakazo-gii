/** What record_mail_tasks tells the model beyond its tool definition. */

export const MAIL_TASKS_LOOK_AGAIN =
  "For each message marked missing, the independent check expects more tasks than you listed, so none of its tasks are recorded yet. Re-read those messages, then call record_mail_tasks once more with only them, every task each holds, and recheck set.";

export const MAIL_TASKS_UNRESOLVED =
  "Messages marked unresolved are recorded, but may hold more tasks than you found. Mention them briefly under Needs you.";

export const MAIL_TASKS_UNKNOWN_MESSAGE = "No message with this id is in the briefing note.";

export const MAIL_TASKS_UNAVAILABLE =
  "Recording mail tasks is not available: the owner's mail could not be read in this run.";
