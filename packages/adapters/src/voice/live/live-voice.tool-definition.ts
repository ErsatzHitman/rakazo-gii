import type { LiveToolDefinition } from "@rakazo/adapter-kit";
import { z } from "zod";

/** What the model may pass to `delegate`. Closed: an extra field is refused, not ignored. */
export const LiveDelegateArgsSchema = z.object({ request: z.string().min(1).max(2000) }).strict();
export const LiveStopWorkArgsSchema = z.object({}).strict();

// Strict function schemas close the object. The shared interface does not name the field, and
// providers that forward the schema as written send it on.
const delegateInput = {
  type: "object",
  properties: {
    request: {
      type: "string",
      description: "The user's request in their own words, complete and self-contained.",
    },
  },
  required: ["request"],
  additionalProperties: false,
} as const;

const stopWorkInput = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
} as const;

/** Exactly delegate { request } and stop_work {}. */
export const LIVE_VOICE_TOOLS: readonly LiveToolDefinition[] = [
  {
    name: "delegate",
    description:
      "Hand work to the assistant: anything that needs email, calendar, files, the web, a computer or a helper, or an answer you do not already have.",
    inputSchema: delegateInput,
  },
  {
    name: "stop_work",
    description:
      "Stop the work now running for this call. Use it only when the person asks to stop.",
    inputSchema: stopWorkInput,
  },
];
