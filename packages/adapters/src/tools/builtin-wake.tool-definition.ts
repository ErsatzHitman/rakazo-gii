import type { ConnectorTool } from "@rakazo/adapter-kit";

export const wakeTools: ConnectorTool[] = [
  {
    name: "wake",
    description:
      'Your own scheduled preparation: it runs once at its time with no one watching, and the owner can see it listed. To get ready for a calendar event you read with list_calendar_events, use action "set" with its eventId and minutesBefore (default 15); setting the same event again moves it. Use "cancel" with eventId when the event is gone, and "list" to see what is scheduled. Reminders and recurring work are schedule_create.',
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["set", "cancel", "list"] },
        eventId: { type: "string", maxLength: 200 },
        minutesBefore: { type: "integer", minimum: 1, maximum: 1440, default: 15 },
      },
      required: ["action"],
    },
  },
];
