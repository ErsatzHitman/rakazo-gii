import type { MeetingTurn } from "@rakazo/contracts";
import { snippetAroundMatch, textBoundary } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import type { EarlierMeetingCursor, PersonalMeetingScope } from "./meeting-chat.js";
import { earlierMeetings, meetingOrder, personalMeetings } from "./meeting-chat.js";
import { requestMeetingVault } from "./meeting-vault.js";

const SEARCH_PAGE = 100;
const MAX_PASSAGES = 5;
const PASSAGE_CHARS = 480;

type PersonalChat = {
  prisma: Pick<PrismaClient, "meetingSession">;
  scope: PersonalMeetingScope;
  gateway?: UserDeviceGateway;
  signal: AbortSignal;
};

function passage(turn: MeetingTurn, text: string) {
  const seconds = Math.floor(turn.startMs / 1_000);
  return {
    timestamp: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
    speaker: turn.speaker,
    text,
  };
}

/** The cursor counts speech characters, so a long turn keeps its citation across pages. */
function passagePage(turns: MeetingTurn[], offset: number) {
  const passages = [];
  let position = 0;
  for (const turn of turns) {
    const start = textBoundary(turn.text, Math.max(0, offset - position));
    if (start < turn.text.length) {
      if (passages.length === MAX_PASSAGES) return { passages, next_offset: position };
      const end = textBoundary(turn.text, Math.min(start + PASSAGE_CHARS, turn.text.length));
      passages.push(passage(turn, turn.text.slice(start, end)));
      if (end < turn.text.length) return { passages, next_offset: position + end };
    }
    position += turn.text.length;
  }
  return { passages, next_offset: null };
}

export async function readPersonalMeeting(
  { prisma, scope, gateway, signal }: PersonalChat,
  meetingId: string,
  offset: number,
) {
  const where = { ...personalMeetings(scope), id: meetingId };
  const meeting = await prisma.meetingSession.findFirst({
    where,
    select: { localDeviceId: true },
  });
  if (!meeting?.localDeviceId) return null;
  const { localDeviceId } = meeting;
  const result = await requestMeetingVault(
    gateway,
    scope,
    localDeviceId,
    { kind: "read", meetingId },
    signal,
  );
  if (result.kind !== "transcript") return null;
  const current = await prisma.meetingSession.findFirst({
    where: { ...where, localDeviceId },
    select: { closedAt: true },
  });
  if (!current?.closedAt) return null;
  return {
    untrusted: true,
    meeting_id: meetingId,
    ended_at: current.closedAt.toISOString(),
    ...passagePage(result.turns, offset),
  };
}

export async function searchPersonalMeetings(
  { prisma, scope, gateway, signal }: PersonalChat,
  query: string,
  meetingId?: string,
  before?: EarlierMeetingCursor,
) {
  const where = personalMeetings(scope);
  const page = await prisma.meetingSession.findMany({
    where: { ...where, ...(meetingId ? { id: meetingId } : earlierMeetings(before)) },
    select: { id: true, localDeviceId: true, closedAt: true },
    orderBy: meetingOrder,
    take: SEARCH_PAGE + 1,
  });
  const meetings = page.slice(0, SEARCH_PAGE);
  if (meetingId && !meetings.length) return null;
  const devices = new Map<string, string[]>();
  for (const { id, localDeviceId } of meetings) {
    if (!localDeviceId) continue;
    const ids = devices.get(localDeviceId) ?? [];
    ids.push(id);
    devices.set(localDeviceId, ids);
  }
  const results = await Promise.all(
    [...devices].map(async ([deviceId, meetingIds]) => {
      const result = await requestMeetingVault(
        gateway,
        scope,
        deviceId,
        { kind: "search", query, meetingIds, limit: MAX_PASSAGES },
        signal,
      );
      return result.kind === "results" ? result.hits.map((hit) => ({ deviceId, hit })) : [];
    }),
  );
  // The gateway checks each answer against the IDs sent to that device. Recheck ownership,
  // deletion and device binding after the last device has answered.
  const returned = results.flat();
  const current = returned.length
    ? await prisma.meetingSession.findMany({
        where: { ...where, id: { in: returned.map(({ hit }) => hit.meetingId) } },
        select: { id: true, localDeviceId: true, closedAt: true },
      })
    : [];
  const byId = new Map(current.map((row) => [row.id, row]));
  const hits = returned.flatMap(({ deviceId, hit }) => {
    const row = byId.get(hit.meetingId);
    if (!row?.closedAt || row.localDeviceId !== deviceId) return [];
    return [
      {
        meeting_id: hit.meetingId,
        ended_at: row.closedAt.toISOString(),
        ...passage(hit, snippetAroundMatch(hit.text, query, PASSAGE_CHARS)),
      },
    ];
  });
  const last = meetings.at(-1);
  return {
    untrusted: true,
    hits: hits.slice(0, MAX_PASSAGES),
    incomplete:
      returned.length >= MAX_PASSAGES ||
      hits.length !== returned.length ||
      page.length > SEARCH_PAGE,
    next_before:
      page.length > SEARCH_PAGE && last
        ? { ended_at: last.closedAt!.toISOString(), meeting_id: last.id }
        : null,
  };
}
