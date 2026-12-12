import type { JobPublisher } from "@rakazo/adapter-kit";
import { OFFICE_NOTES_TIDY_DELAY_MS, officeNotesTidyJob } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { CHIEF_KIND } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { isStrategicInitiativeRun } from "../routines/strategic-run.js";
import type { SpecialistOrigin } from "../specialists/specialist-context.js";
import { specialistReadOrigin } from "../specialists/specialist-context.js";
import {
  OFFICE_NOTES_BULK_WITH_ENTRIES,
  OFFICE_NOTES_REPLAY_UNREADABLE,
} from "./office-notes.prompt.js";

export const OFFICE_NOTE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "look_up_notes",
  "update_notes",
]);

/**
 * The briefing and the chat land where every member of a shared Space can read them, and so does
 * the Chief's semantic memory. Only a Space with one member, in an organization of one, keeps notes.
 */
export async function isPrivateSpace(
  prisma: Pick<PrismaClient, "space">,
  space: { spaceId: string; userId: string },
): Promise<boolean> {
  const { userId } = space;
  return (
    (await prisma.space.count({
      where: {
        id: space.spaceId,
        memberships: { some: { userId }, every: { userId } },
        organization: { members: { every: { userId } } },
      },
    })) > 0
  );
}

const NOTE_TRIGGERS = new Set(["user", "follow_up", "routine"]);

export interface OfficeNotesAccess {
  /** This run may look notes up. Recording additionally requires update_notes. */
  allowed: boolean;
}

const NO_ACCESS: OfficeNotesAccess = { allowed: false };

/**
 * Whether this run may use the Chief's notes: the Chief's own chat or routine for its owner,
 * never a group, channel, strategic sweep or run that reaches the owner's computer, and only in
 * a private Space. Tool declarations are not an authorization boundary: handlers ask again.
 */
export async function officeNotesAccess(
  deps: { prisma: PrismaClient; officeNotesKey?: string },
  input: {
    run: { trigger: string; clientNonce: string | null; userId: string; spaceId: string };
    origin?: SpecialistOrigin | null;
    bot: { kind: string | null; userId: string };
    thread: { botId: string | null; groupId: string | null; externalConversationId: string | null };
    botId: string;
    ownerComputerRoutine: boolean;
    messagingChannelRun: boolean;
  },
): Promise<OfficeNotesAccess> {
  const { run, bot } = input;
  const delegated = specialistReadOrigin(run.trigger, bot.userId, input.origin);
  const thread = delegated?.thread ?? input.thread;
  if (
    !deps.officeNotesKey ||
    bot.kind !== CHIEF_KIND ||
    run.userId !== bot.userId ||
    thread.botId !== input.botId ||
    thread.groupId ||
    thread.externalConversationId ||
    !NOTE_TRIGGERS.has(delegated?.trigger ?? run.trigger) ||
    isStrategicInitiativeRun(run) ||
    input.ownerComputerRoutine ||
    input.messagingChannelRun
  )
    return NO_ACCESS;
  return { allowed: await isPrivateSpace(deps.prisma, run) };
}

/**
 * What a routine run is told about notes. Meeting preparation looks notes up through its own
 * prompt, so only a run that can record is told to.
 */
export function officeNotesRecording(
  access: OfficeNotesAccess,
  offered: readonly { name: string }[],
): boolean {
  return access.allowed && offered.some((tool) => tool.name === "update_notes");
}

type BulkKind = "all" | "person" | "meeting" | "commitment";
const BULK_KINDS: readonly string[] = ["all", "person", "meeting", "commitment"];

/**
 * How an update_notes call is held and stored. Forgetting a whole kind waits for the owner's
 * card and is stored as it is called, since an approved replay restores its arguments from that
 * request. Every other call is stored as counts, so no name, email or fact reaches the
 * effect row, which is not encrypted.
 */
export function prepareOfficeRecord(
  args: Record<string, unknown>,
  replay: boolean,
): { refusal: { code: string; message: string } } | { held: boolean; effect: unknown } {
  const forgetAll = typeof args.forgetAll === "string" ? args.forgetAll : undefined;
  if (replay && !BULK_KINDS.includes(forgetAll ?? ""))
    return {
      refusal: { code: "notes_replay_unreadable", message: OFFICE_NOTES_REPLAY_UNREADABLE },
    };
  if (forgetAll === undefined || !BULK_KINDS.includes(forgetAll)) {
    const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
    return { held: false, effect: { entries: count(args.entries), forget: count(args.forget) } };
  }
  if (args.entries !== undefined || args.forget !== undefined)
    return {
      refusal: { code: "notes_bulk_with_entries", message: OFFICE_NOTES_BULK_WITH_ENTRIES },
    };
  return { held: true, effect: { forgetAll: forgetAll as BulkKind } };
}

/**
 * Arms the tidy for a Chief that wrote notes. A tidy already waiting keeps its time, so a busy day
 * of writes is one tidy; a failed enqueue only delays the cleanup until the next write.
 */
export async function armOfficeNotesTidy(
  jobs: JobPublisher,
  botId: string,
  now = new Date(),
): Promise<void> {
  await bestEffort(
    "arm the notes tidy",
    jobs.enqueue(officeNotesTidyJob(botId, new Date(now.getTime() + OFFICE_NOTES_TIDY_DELAY_MS))),
  );
}
