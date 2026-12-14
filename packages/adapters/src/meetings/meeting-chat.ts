import { isAppConnectionFollowUp } from "@rakazo/core";
import type { Message, Prisma, PrismaClient, Run } from "@rakazo/db";
import { mayBeChannelMessage } from "@rakazo/db";
import type { SpecialistOrigin } from "../specialists/specialist-context.js";
import { specialistReadOrigin } from "../specialists/specialist-context.js";
import { meetingTranscriptText, readMeetingTurns } from "./meeting-transcript.js";

type MeetingChat = { spaceId: string; botId: string };
export type PersonalMeetingScope = MeetingChat & { userId: string };
export type EarlierMeetingCursor = { ended_at: string; meeting_id: string };
export const meetingOrder = [
  { closedAt: "desc" },
  { id: "desc" },
] satisfies Prisma.MeetingSessionOrderByWithRelationInput[];
const meetingSummary = {
  id: true,
  platform: true,
  closedAt: true,
  status: true,
  sharedArtifact: { select: { name: true } },
} satisfies Prisma.MeetingSessionSelect;
type MeetingChatThread = {
  id: string;
  botId: string | null;
  groupId: string | null;
  externalConversationId: string | null;
};

export function isMeetingChat(
  run: MeetingChat & { trigger: string; userId: string; specialistProfileId: string | null },
  thread: MeetingChatThread,
  source: Pick<Message, "id" | "role" | "threadId" | "blocks"> | null,
  access: {
    ownerId: string;
    origin: SpecialistOrigin | null;
    ownerComputerRoutine: boolean;
    nonOwnerChatRun: boolean;
  },
) {
  if (access.ownerComputerRoutine || access.nonOwnerChatRun) return false;
  // Helpers have a separate work thread. Only their validated originating conversation can
  // authorize shared transcripts. The run's tool scope still has the last word.
  if (specialistReadOrigin(run.trigger, access.ownerId, access.origin)) return true;
  return (
    thread.botId === run.botId &&
    !thread.groupId &&
    !thread.externalConversationId &&
    (run.trigger === "user" ||
      (run.trigger === "routine" && !!run.specialistProfileId && run.userId === access.ownerId) ||
      (run.trigger === "follow_up" &&
        source?.role === "user" &&
        source.threadId === thread.id &&
        !mayBeChannelMessage(source)))
  );
}

/** Personal recordings cannot be inherited by a helper, even with a trusted origin. */
export function isPersonalMeetingChat(
  run: Pick<Run, "trigger" | "clientNonce" | "userId" | "botId" | "threadId" | "sourceMessageId">,
  thread: MeetingChatThread,
  source: Pick<Message, "id" | "role" | "threadId" | "blocks" | "authorUserId"> | null,
  ownerId: string,
) {
  return (
    (run.trigger === "user" || run.trigger === "follow_up") &&
    !isAppConnectionFollowUp(run) &&
    run.userId === ownerId &&
    run.threadId === thread.id &&
    thread.botId === run.botId &&
    !thread.groupId &&
    !thread.externalConversationId &&
    source?.role === "user" &&
    source.id === run.sourceMessageId &&
    source.threadId === thread.id &&
    source.authorUserId === ownerId &&
    !mayBeChannelMessage(source)
  );
}

export function personalMeetings({
  spaceId,
  botId,
  userId,
}: PersonalMeetingScope): Prisma.MeetingSessionWhereInput {
  return {
    spaceId,
    botId,
    userId,
    bot: { userId, spaceId },
    shareTranscript: false,
    transcript: null,
    localDeviceId: { not: null },
    closedAt: { not: null },
    status: "ready",
  };
}

/** The reply is visible to the Space. Employees can have a solo Space inside a team organization. */
export async function isPersonalMeetingSpace(
  prisma: Pick<PrismaClient, "space">,
  { spaceId, userId }: PersonalMeetingScope,
) {
  return (
    (await prisma.space.count({
      where: { id: spaceId, memberships: { some: { userId }, every: { userId } } },
    })) > 0
  );
}

/** Discover availability without putting personal meeting metadata in the system prompt. */
export async function hasPersonalMeetings(
  prisma: Pick<PrismaClient, "meetingSession" | "space">,
  chat: PersonalMeetingScope,
) {
  const meeting = await prisma.meetingSession.findFirst({
    where: personalMeetings(chat),
    select: { id: true },
  });
  return !!meeting && isPersonalMeetingSpace(prisma, chat);
}

function completedMeetings(chat: MeetingChat): Prisma.MeetingSessionWhereInput {
  return {
    spaceId: chat.spaceId,
    botId: chat.botId,
    shareTranscript: true,
    localDeviceId: null,
    closedAt: { not: null },
    status: { in: ["processing", "ready"] },
  };
}

export function earlierMeetings(before?: EarlierMeetingCursor): Prisma.MeetingSessionWhereInput {
  if (!before) return {};
  const endedAt = new Date(before.ended_at);
  return {
    OR: [{ closedAt: { lt: endedAt } }, { closedAt: endedAt, id: { lt: before.meeting_id } }],
  };
}

export async function recentChatMeetings(
  prisma: Pick<PrismaClient, "meetingSession">,
  chat: MeetingChat,
) {
  const latest = await prisma.meetingSession.findMany({
    where: completedMeetings(chat),
    select: meetingSummary,
    orderBy: meetingOrder,
    take: 5,
  });
  if (latest.length < 5 || latest.some(({ status }) => status === "ready")) return latest;
  const olderReady = await prisma.meetingSession.findFirst({
    where: {
      ...completedMeetings(chat),
      status: "ready",
      id: { notIn: latest.map(({ id }) => id) },
    },
    select: meetingSummary,
    orderBy: meetingOrder,
  });
  return olderReady ? [...latest, olderReady] : latest;
}

export async function listChatTranscripts(
  prisma: Pick<PrismaClient, "meetingSession">,
  chat: MeetingChat,
  before?: EarlierMeetingCursor,
  personalOwner?: string,
) {
  const shared = completedMeetings(chat);
  const allowed = personalOwner
    ? { OR: [shared, personalMeetings({ ...chat, userId: personalOwner })] }
    : shared;
  const records = await prisma.meetingSession.findMany({
    where: {
      AND: [allowed, earlierMeetings(before)],
      status: "ready",
    },
    select: { id: true, platform: true, closedAt: true, shareTranscript: true },
    orderBy: meetingOrder,
    take: 11,
  });
  const meetings = records.slice(0, 10).map(({ id, platform, closedAt, shareTranscript }) => ({
    meeting_id: id,
    platform,
    ended_at: closedAt!.toISOString(),
    ...(!shareTranscript && { personal: true }),
  }));
  const last = meetings.at(-1);
  return {
    meetings,
    next_before:
      records.length > meetings.length && last
        ? { ended_at: last.ended_at, meeting_id: last.meeting_id }
        : null,
  };
}

export async function readChatMeeting(
  prisma: Pick<PrismaClient, "meetingSession">,
  chat: MeetingChat,
  id: string,
  offset: number,
) {
  const meeting = await prisma.meetingSession.findFirst({
    where: { ...completedMeetings(chat), id, status: "ready" },
    select: { id: true, transcript: true, closedAt: true },
  });
  if (meeting?.transcript == null) return null;
  const transcript = meetingTranscriptText(readMeetingTurns(meeting.id, meeting.transcript));
  const end = offset + 8_000;
  return {
    untrusted: true,
    ended_at: meeting.closedAt!.toISOString(),
    transcript: transcript.slice(offset, end),
    next_offset: end < transcript.length ? end : null,
  };
}
