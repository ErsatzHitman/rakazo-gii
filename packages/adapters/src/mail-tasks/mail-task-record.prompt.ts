/** What record_mail_tasks tells the model beyond its tool definition. */

export const MAIL_TASKS_LOOK_AGAIN =
  "A message marked missing is recorded with the tasks you listed, but the independent check expects more, so it may hold more. Re-read those messages, then call record_mail_tasks once more with only them, every task each holds, repeating each task you already listed in exactly the same words, due date and time so it is not recorded twice, and recheck set.";

export const MAIL_TASKS_UNRESOLVED =
  "Messages marked unresolved are recorded as you listed them, but may hold more tasks than you found. Mention them briefly under Needs you.";

export const MAIL_TASKS_UNCHECKED =
  "Messages marked unchecked are recorded from your reading alone, because the independent check could not judge them. Say so briefly under Needs you.";

export const MAIL_TASKS_NOT_RECORDED =
  "A message with notRecorded had tasks the notes could not hold, so they are not on the task list. Say so briefly under Needs you.";

export const MAIL_TASKS_OLDER_MAIL =
  "Older mail from the last 24 hours was not read for tasks. Say so briefly under Needs you.";

export const MAIL_TASKS_UNKNOWN_MESSAGE = "No message with this id is in the briefing note.";

export const MAIL_TASKS_UNAVAILABLE =
  "Recording mail tasks is not available: the owner's mail could not be read in this run.";
