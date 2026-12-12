import type { ConnectorTool } from "@rakazo/adapter-kit";
import { z } from "zod";

export const READ_MEETING_TRANSCRIPT = "read_meeting_transcript";

export const meetingTranscriptArgs = z.object({
  meeting_id: z.string().min(1).max(128).optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  before: z
    .object({ ended_at: z.iso.datetime(), meeting_id: z.string().min(1).max(128) })
    .optional(),
});

export const meetingTranscriptTool: ConnectorTool = {
  name: READ_MEETING_TRANSCRIPT,
  description:
    "Read a shared transcript by meeting_id (continue with offset=next_offset). Omit meeting_id to list meetings (before=next_before).",
  inputSchema: z.toJSONSchema(meetingTranscriptArgs, { io: "input" }),
  readOnly: true,
};
