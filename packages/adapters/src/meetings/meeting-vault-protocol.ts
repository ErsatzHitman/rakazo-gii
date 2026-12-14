import { MeetingTurnSchema } from "@rakazo/contracts";
import { z } from "zod";

const id = z.string().min(1).max(256);
const turns = z.array(MeetingTurnSchema).max(100_000);
const operation = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("save"),
    meetingId: id,
    endedAt: z.iso.datetime(),
    platform: z.string().min(1).max(64),
    turns,
  }),
  z.object({ kind: z.literal("read"), meetingId: id }),
  z.object({ kind: z.literal("delete"), meetingId: id }),
  z.object({
    kind: z.literal("search"),
    query: z.string().trim().min(1).max(512),
    meetingIds: z.array(id).min(1).max(1000),
    limit: z.number().int().min(1).max(20),
  }),
]);

export const meetingVaultRequest = z.object({
  method: z.literal("meetingVault"),
  userId: id,
  spaceId: id,
  botId: id,
  operation,
});
export const meetingVaultResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["saved", "deleted", "missing"]) }),
  z.object({ kind: z.literal("transcript"), turns }),
  z.object({
    kind: z.literal("results"),
    hits: z.array(MeetingTurnSchema.extend({ meetingId: id })).max(20),
  }),
]);
export type MeetingVaultRequest = z.infer<typeof meetingVaultRequest>;
export type MeetingVaultOperation = z.infer<typeof operation>;
export type MeetingVaultResult = z.infer<typeof meetingVaultResult>;
