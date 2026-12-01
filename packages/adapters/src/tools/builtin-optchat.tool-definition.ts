import type { ConnectorTool } from "@rakazo/adapter-kit";
import { z } from "zod";

export const ZOOM_TOOL = "zoom";
export const DATE_TOOL = "date";

/** The two tools that read the conversation's log: offered to runs that remember it as a view. */
export const OPTCHAT_TOOL_NAMES: ReadonlySet<string> = new Set([ZOOM_TOOL, DATE_TOOL]);

export const ZoomInputSchema = z
  .object({
    id: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("The first message of the line, as in the view's id+n."),
    n: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("How many messages the line covers: a power of 2, and id a multiple of it."),
    page: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("The next page of a long message or chat, from 0."),
    agent: z.string().min(1).max(100).optional().describe("A specialist's name, to read its chat."),
  })
  .refine((input) => (input.agent !== undefined) !== (input.id !== undefined), {
    message: "Give either agent, or id and n.",
  })
  .refine((input) => input.agent !== undefined || input.n !== undefined, {
    message: "Give n with id.",
  });

export const DateInputSchema = z.object({
  id: z.number().int().min(0).describe("The message, by the id of the view's id+n lines."),
});

export const optchatTools: ConnectorTool[] = [
  {
    name: ZOOM_TOOL,
    description:
      "Open the line id+n of the view into the two lines of n/2 under it; n = 1 gives the message whole. n is a power of 2 and id a multiple of n. A long message comes in pages. With agent instead, gives the whole chat of that specialist.",
    inputSchema: z.toJSONSchema(ZoomInputSchema, { io: "input" }),
    readOnly: true,
  },
  {
    name: DATE_TOOL,
    description: "The date and time of message id.",
    inputSchema: z.toJSONSchema(DateInputSchema, { io: "input" }),
    readOnly: true,
  },
];
