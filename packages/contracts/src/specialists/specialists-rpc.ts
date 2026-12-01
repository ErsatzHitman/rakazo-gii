import { eventIterator, oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { ThreadMessageSchema } from "../threads/thread-message.js";

export const SpecialistStatus = z.enum(["running", "waiting", "completed", "failed", "stopped"]);
export type SpecialistStatus = z.infer<typeof SpecialistStatus>;

/** One temporary specialist the Chief of Staff started. */
export const SpecialistSchema = z.object({
  runId: Id,
  /** The Chief of Staff's card for it, in the Chief of Staff's conversation. */
  cardMessageId: Id,
  /** The specialist's role. */
  name: z.string(),
  task: z.string(),
  /** The saved specialist it runs as, when it was started from one. */
  profileId: Id.nullable(),
  profileName: z.string().nullable(),
  /** The version of the profile it started with. */
  profileVersion: z.number().int().nullable(),
  status: SpecialistStatus,
  /** What it is doing now, while it works. */
  progress: z.string().nullable(),
  /** Its report, once it ended. */
  result: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Specialist = z.infer<typeof SpecialistSchema>;

export const SpecialistDetailSchema = SpecialistSchema.extend({
  /** Its own conversation; null for a person other than the one whose run it is. */
  transcript: z.array(ThreadMessageSchema).nullable(),
});
export type SpecialistDetail = z.infer<typeof SpecialistDetailSchema>;

const runInput = z.object({ runId: Id });

export const specialistsRpc = {
  specialists: {
    /** Working or waiting specialists first, then those that ended in the last day. */
    list: oc.output(z.array(SpecialistSchema)),
    get: oc.input(runInput).output(SpecialistDetailSchema),
    /** A signal, with no content, each time the specialist's conversation changes. Read `get` again. */
    subscribe: oc
      .input(runInput)
      .output(eventIterator(z.object({ type: z.enum(["change", "heartbeat"]) }))),
    stop: oc.input(runInput).output(z.object({ ok: z.literal(true) })),
  },
};
