import type { ConnectorTool } from "@rakazo/adapter-kit";
import * as z from "zod";

export const MAIL_TASKS_TOOL = "record_mail_tasks";

const MAIL_TASK_KINDS = ["meeting", "deadline", "follow_up", "other"] as const;

export const MailTaskInputSchema = z.object({
  what: z.string().min(1).max(160).describe("One action, in a few plain words."),
  kind: z.enum(MAIL_TASK_KINDS),
  due: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("YYYY-MM-DD"),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional()
    .describe("HH:mm, 24 hour, when the message states one."),
});

export const RecordMailTasksInputSchema = z.object({
  messages: z
    .array(
      z.object({
        id: z.string().max(400).describe("The message id from the note."),
        tasks: z.array(MailTaskInputSchema).max(8),
        recheck: z
          .boolean()
          .optional()
          .describe("Set when re-reading a message you were asked to."),
      }),
    )
    .min(1)
    .max(20),
});

export type RecordMailTasksInput = z.infer<typeof RecordMailTasksInputSchema>;

/** Briefing runs only: the tasks the briefing's mail asks of the owner. */
export const mailTaskTools: ConnectorTool[] = [
  {
    name: MAIL_TASKS_TOOL,
    description:
      "Records the tasks each message in the briefing note asks of the owner. List every message by its id; a message with nothing to do gets an empty list. Each separate action is its own task, with its due date and its time when the message states them. A second, independent check compares the count for each message and may ask you to look again: re-read those and call once more with recheck set.",
    inputSchema: z.toJSONSchema(RecordMailTasksInputSchema, { io: "input" }),
  },
];
