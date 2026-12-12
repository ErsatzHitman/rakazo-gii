import { READ_MEETING_TRANSCRIPT } from "../meetings/meeting-chat.tool-definition.js";

export const PREP_MEMORY_READS: readonly string[] = [
  "recall_memory",
  "reflect_memory",
  "search_history",
  "read_history",
  "scratchpad_list",
  "look_up_notes",
];

/** Preparation may read shared transcripts, workspace files and commitments. Mail comes only
 * from the guarded calendar and mail lookup at fire time. No sending, browsing or writes. */
export const PREP_TOOL_SCOPE: readonly string[] = [
  ...PREP_MEMORY_READS,
  READ_MEETING_TRANSCRIPT,
  "list_files",
  "read_file",
  "board_tickets",
  "ticket_get",
];
