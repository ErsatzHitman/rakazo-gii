import { READ_MEETING_TRANSCRIPT } from "./meeting-chat.tool-definition.js";

export const TRANSCRIPT_RESULT_OMITTED =
  "This meeting tool result was omitted from the saved turn. Read it again if needed.";

type RecentMeeting = {
  id: string;
  platform: string;
  closedAt: Date | null;
  status: string;
  sharedArtifact: { name: string } | null;
};

export function recentMeetingContext(
  meetings: readonly RecentMeeting[],
  canReadTranscript: boolean,
) {
  if (!meetings.length) return undefined;
  return [
    "<recent_bot_meetings>",
    "These are recent shared meetings this bot attended. A processing transcript is still being prepared.",
    ...(canReadTranscript
      ? [
          `Use ${READ_MEETING_TRANSCRIPT} for meeting questions. Read shared transcripts by ID or list other available meetings without arguments.`,
        ]
      : []),
    "A transcript with an artifact filename is available in this bot's Artifacts.",
    JSON.stringify(
      meetings.map(({ id, platform, closedAt, status, sharedArtifact }) => ({
        id,
        platform,
        endedAt: closedAt,
        transcript: status,
        artifact: sharedArtifact?.name,
      })),
    ),
    "</recent_bot_meetings>",
  ].join("\n");
}
