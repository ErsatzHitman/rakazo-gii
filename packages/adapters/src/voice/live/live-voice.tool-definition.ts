// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { LiveToolDefinition } from "@rakazo/adapter-kit";

/** Exactly delegate { request } and stop_work {}. */
export const LIVE_VOICE_TOOLS: readonly LiveToolDefinition[] = [
  {
    name: "delegate",
    description: "Hand the person's request to the bot that does the work.",
    inputSchema: {
      type: "object",
      properties: { request: { type: "string", description: "What the person asked for." } },
      required: ["request"],
    },
  },
  {
    name: "stop_work",
    description: "Stop the work in progress.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
];
