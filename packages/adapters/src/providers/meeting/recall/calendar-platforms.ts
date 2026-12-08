import type { MeetingCalendarPlatform } from "@rakazo/contracts";

interface CalendarPlatformDescriptor {
  recallPlatform: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  authorizeParams: Record<string, string>;
  /** Sent again on the token call, as the provider requires for some platforms. */
  redeemScope?: string;
  /** Token errors that mean this sign-in is spent, so the person should start it again. */
  rejections: readonly string[];
  /** The OAuth client the operator registered, read by name so the settings scan finds it. */
  client: (env: NodeJS.ProcessEnv) => { id?: string; secret?: string };
  /** The two settings, named in the error when only one is set. */
  clientSettings: string;
}

const outlookScope = "offline_access openid email https://graph.microsoft.com/Calendars.Read";

export const calendarPlatforms: Record<MeetingCalendarPlatform, CalendarPlatformDescriptor> = {
  google: {
    recallPlatform: "google_calendar",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope:
      "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/userinfo.email",
    authorizeParams: { access_type: "offline", prompt: "consent" },
    rejections: ["invalid_grant", "access_denied"],
    client: (env) => ({
      id: env.MEETING_CALENDAR_CLIENT_ID,
      secret: env.MEETING_CALENDAR_CLIENT_SECRET,
    }),
    clientSettings: "MEETING_CALENDAR_CLIENT_ID and MEETING_CALENDAR_CLIENT_SECRET",
  },
  outlook: {
    recallPlatform: "microsoft_outlook",
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: outlookScope,
    authorizeParams: { response_mode: "query" },
    redeemScope: outlookScope,
    rejections: ["invalid_grant", "interaction_required", "consent_required", "access_denied"],
    client: (env) => ({
      id: env.MEETING_CALENDAR_OUTLOOK_CLIENT_ID,
      secret: env.MEETING_CALENDAR_OUTLOOK_CLIENT_SECRET,
    }),
    clientSettings: "MEETING_CALENDAR_OUTLOOK_CLIENT_ID and MEETING_CALENDAR_OUTLOOK_CLIENT_SECRET",
  },
};
