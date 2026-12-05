import type { ConnectorTool } from "@rakazo/adapter-kit";

export const wakeTools: ConnectorTool[] = [
  {
    name: "wake",
    description:
      'Your scheduled meeting preparations. They are made for you for meetings with other attendees; do not create them. Use "list" to see them and "cancel" with eventId to skip one. Reminders and recurring work are schedule_create.',
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "cancel"] },
        eventId: { type: "string", maxLength: 512 },
      },
      required: ["action"],
    },
  },
];
