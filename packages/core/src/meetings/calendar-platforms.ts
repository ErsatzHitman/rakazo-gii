import type { MeetingCalendarPlatform } from "@rakazo/contracts";

export const meetingCalendarPlatformNames: Record<MeetingCalendarPlatform, string> = {
  google: "Google Calendar",
  outlook: "Outlook Calendar",
};

export function meetingCalendarChoices(platforms: readonly MeetingCalendarPlatform[]) {
  return platforms.map((platform) => ({ platform, label: meetingCalendarPlatformNames[platform] }));
}
