import type { MeetingCalendarPlatform } from "@rakazo/contracts";
import { calendarPlatforms } from "./calendar-platforms.js";
import { RecallMeetingProvider, verifyRecallSignature } from "./recall-meeting.js";

export async function configuredRecallMeeting(source: NodeJS.ProcessEnv) {
  const apiKey = source.MEETING_API_KEY?.trim();
  const secret = source.MEETING_WEBHOOK_SECRET?.trim();
  const region = source.MEETING_REGION?.trim();
  const prefix = source.MEETING_WEBHOOK_SIGNATURE?.trim() || "webhook";
  if (
    !apiKey ||
    !secret?.startsWith("whsec_") ||
    !region ||
    !["us-east-1", "us-west-2", "eu-central-1", "ap-northeast-1"].includes(region) ||
    (prefix !== "webhook" && prefix !== "svix")
  ) {
    throw new Error("The meeting provider needs a region, API key, and webhook signing secret");
  }
  const origin = `https://${region}.recall.ai`;
  const meeting = new RecallMeetingProvider({ origin, apiKey, verification: { secret, prefix } });

  const clients = (Object.keys(calendarPlatforms) as MeetingCalendarPlatform[]).flatMap(
    (platform) => {
      const { clientIdVar, clientSecretVar } = calendarPlatforms[platform];
      const clientId = source[clientIdVar]?.trim();
      const clientSecret = source[clientSecretVar]?.trim();
      if (!clientId && !clientSecret) return [];
      if (!clientId || !clientSecret) {
        throw new Error(`${clientIdVar} and ${clientSecretVar} must be set together`);
      }
      return [{ platform, clientId, clientSecret }];
    },
  );
  if (!clients.length) return { meeting };
  const calendarSecret = source.MEETING_CALENDAR_WEBHOOK_SECRET?.trim() || secret;
  if (!calendarSecret.startsWith("whsec_")) {
    throw new Error("The meeting calendar needs a webhook signing secret");
  }
  const { RecallCalendarProvider } = await import("./calendar-provider.js");
  const calendar = new RecallCalendarProvider({
    baseUrl: origin,
    apiKey,
    clients,
    verify: (body, headers) =>
      verifyRecallSignature({ secret: calendarSecret, prefix }, body, headers),
  });
  return { meeting, calendar };
}
