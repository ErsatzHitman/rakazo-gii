import * as z from "zod";
import { TimeZoneSchema } from "../account/preferences.js";
import { Id } from "../ids.js";

/** The error code clients switch on when the viewer is not the owner of this Space's Chief. */
export const MORNING_BRIEFING_UNAVAILABLE = "briefing_unavailable";

export const MorningBriefingSchema = z.object({
  /** True only for this Space's Chief, viewed by its owner. */
  available: z.boolean(),
  /** The viewer's briefing routine exists and is active. */
  enabled: z.boolean(),
  /**
   * The clock ("8:00 AM" form) when the schedule is every day at a time the app offers, else null:
   * the owner set another schedule elsewhere, and clients then offer no time choice.
   */
  time: z.string().nullable(),
  /** The routine's id whenever it exists, active or not. */
  routineId: Id.nullable(),
});
export type MorningBriefing = z.infer<typeof MorningBriefingSchema>;

export const MorningBriefingSetInput = z.object({
  enabled: z.boolean(),
  /** One of the routine schedule times; omitted keeps the current schedule. Ignored when turning off. */
  time: z.string().max(8).optional(),
  /** The device zone, used only when creating the routine for an account with no saved zone. */
  timeZone: TimeZoneSchema.optional(),
});
export type MorningBriefingSetInput = z.infer<typeof MorningBriefingSetInput>;
