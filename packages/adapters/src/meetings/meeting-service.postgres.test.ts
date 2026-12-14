import { randomUUID } from "node:crypto";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { createDb, createThreadEvents, runAsSystem, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { UserDeviceEmulator } from "../computers/host/user-device-emulator.js";
import { MeetingEmulator } from "../providers/meeting/emulator/meeting-emulator.js";
import { GraphileJobPublisher } from "../runs/wakeups/wakeup.js";
import { createArtifactStore } from "../storage/artifact-store-factory.js";
import {
  hasPersonalMeetings,
  listChatTranscripts,
  readChatMeeting,
  recentChatMeetings,
} from "./meeting-chat.js";
import { searchPersonalMeetings } from "./meeting-chat-personal.js";
import { MeetingService } from "./meeting-service.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

describe.skipIf(!databaseUrl)("meeting transcript recovery in PostgreSQL", () => {
  let db: ReturnType<typeof createDb>;
  let jobs: GraphileJobPublisher;
  const organizationId = randomUUID();
  const userId = randomUUID();
  const spaceId = randomUUID();
  const botId = randomUUID();
  const email = `${userId}@meeting.example.test`;
  const actor = { userId, spaceId, email, isDeploymentOwner: false };
  const teammate = { spaceId, userId: randomUUID() };
  const outsider = { spaceId: randomUUID(), userId: randomUUID() };
  beforeAll(async () => {
    db = createDb(databaseUrl!);
    const { prisma, pool } = db;
    jobs = new GraphileJobPublisher(pool);
    await runAsSystem("seed meeting recovery fixture", async () => {
      const now = new Date();
      await prisma.user.create({ data: { id: userId, email, name: "Fixture" } });
      await prisma.organization.create({
        data: { id: organizationId, name: "Fixture", slug: organizationId, createdAt: now },
      });
      await prisma.space.create({ data: { id: spaceId, organizationId, name: "Fixture" } });
      await prisma.member.create({
        data: { id: randomUUID(), organizationId, userId, role: "owner", createdAt: now },
      });
      await prisma.user.create({
        data: {
          id: teammate.userId,
          email: `${teammate.userId}@meeting.example.test`,
          name: "Another employee",
        },
      });
      await prisma.member.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId: teammate.userId,
          role: "member",
          createdAt: now,
        },
      });
      await prisma.spaceMember.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId,
          spaceId,
          role: "owner",
          createdAt: now,
        },
      });
      await prisma.bot.create({
        data: { id: botId, userId, spaceId, color: "ink", name: "Atlas" },
      });
    });
  });
  afterAll(async () => {
    await jobs.close();
    await db.pool.end();
  });

  it("binds an auto-joined meeting to the employee's PC and recalls it in their solo Space", async () => {
    const { prisma } = db;
    const gateway = new UserDeviceEmulator();
    const provider = new MeetingEmulator();
    const service = new MeetingService({
      prisma,
      jobs,
      events: createThreadEvents(prisma),
      userDevices: gateway,
      provider,
    });
    const scope = { spaceId, userId, botId };
    await runAsTenant(actor, async () => {
      const now = new Date();
      const { id } = await prisma.meetingSession.create({
        data: {
          ...scope,
          platform: "microsoft_teams",
          provider: provider.describe().id,
          status: "processing",
          scheduledFor: now,
          closedAt: now,
          expiresAt: now,
          receivedAt: now,
          recordingId: randomUUID(),
          shareTranscript: true,
        },
      });
      await service.work({ sessionId: id, action: "transcript" });
      expect(await hasPersonalMeetings(prisma, scope)).toBe(true);
      const result = await searchPersonalMeetings(
        { prisma, scope, gateway, signal: new AbortController().signal },
        "final copy",
      );
      expect(result?.hits).toMatchObject([
        { meeting_id: id, speaker: "Sam Chen", timestamp: "0:14" },
      ]);
      await service.deleteTranscript(actor, id);
      expect(await hasPersonalMeetings(prisma, scope)).toBe(false);
    });
  });

  it("marks delivery failed and removes the provider copy when a paired desktop refuses the save", async () => {
    const { prisma } = db;
    const provider = new MeetingEmulator();
    const userDevices = new UserDeviceEmulator();
    const service = new MeetingService({
      prisma,
      jobs,
      events: createThreadEvents(prisma),
      userDevices,
      provider,
    });
    await runAsTenant(actor, async () => {
      await service.join(actor, botId, "https://meet.google.com/abc-defg-hij");
      const { id } = await prisma.meetingSession.findFirstOrThrow({
        where: { botId, status: "joined" },
      });
      vi.spyOn(userDevices, "connected").mockResolvedValue(null);
      await service.leave(actor, id);
      expect(
        await prisma.meetingSession.findUniqueOrThrow({
          where: { id },
          omit: { transcript: false },
        }),
      ).toMatchObject({
        status: "failed",
        transcript: null,
        recordingId: null,
        shareTranscript: false,
      });
    });
  });

  it("commits a pending transcript and its Graphile backup together", async () => {
    const { prisma } = db;
    const provider = new MeetingEmulator();
    const request = vi
      .spyOn(provider, "requestTranscript")
      .mockImplementation(async (recordingId) => ({
        id: `transcript-${recordingId}`,
        ready: false,
      }));
    const events = createThreadEvents(prisma);
    const publish = vi.spyOn(events, "publishSpaceChange");
    const userDevices = new UserDeviceEmulator();
    const service = new MeetingService({ prisma, jobs, provider, events, userDevices });
    const artifactStore = createArtifactStore(".", prisma, {});
    const legacyMeeting = async () => {
      const row = await prisma.meetingSession.create({
        data: {
          spaceId,
          userId,
          botId,
          provider: provider.describe().id,
          platform: "google_meet",
          status: "ready",
          closedAt: new Date(),
          expiresAt: new Date(),
          transcript: JSON.stringify(await provider.downloadTranscript()),
        },
      });
      return row.id;
    };
    const sessionId = await runAsTenant(actor, async () => {
      await service.join(actor, botId, "https://meet.google.com/abc-defg-hij");
      const { meetings } = await service.list(actor, botId);
      const sessionId = meetings[0]!.id;
      await service.leave(actor, sessionId);
      expect(publish).not.toHaveBeenCalledWith(spaceId, "artifacts");
      const pending = await prisma.meetingSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(pending.transcriptId).toBe(`transcript-recording-${sessionId}`);
      expect(pending.status).toBe("processing");
      expect(await recentChatMeetings(prisma, { ...actor, botId })).toEqual([]);
      expect(await readChatMeeting(prisma, { ...actor, botId }, sessionId, 0)).toBeNull();

      request.mockImplementation(async (recordingId) => ({
        id: `transcript-${recordingId}`,
        ready: true,
      }));
      // A completion webhook is optional once Graphile holds the deadline check.
      await service.work({ sessionId, action: "transcript-check" });
      expect(publish).not.toHaveBeenCalledWith(spaceId, "artifacts");
      expect(
        await prisma.meetingSession.findUniqueOrThrow({
          where: { id: sessionId },
          omit: { transcript: false },
        }),
      ).toMatchObject({
        status: "ready",
        localDeviceId: "emulated-device",
        transcript: null,
        shareTranscript: false,
        recordingId: null,
      });
      const result = await service.transcript(actor, sessionId);
      expect(result.localOnly).toBe(true);
      expect(result.turns[0]?.speaker).toBe("Alex Rivera");
      await expect(service.shareTranscript(actor, sessionId)).rejects.toMatchObject({
        kind: "FORBIDDEN",
      });
      await expect(service.transcript({ ...actor, ...teammate }, sessionId)).rejects.toMatchObject({
        kind: "NOT_FOUND",
      });
      await service.deleteTranscript(actor, sessionId);
      await expect(service.transcript(actor, sessionId)).rejects.toMatchObject({
        kind: "NOT_FOUND",
      });

      // Only a pre-existing server transcript can still be shared as a Space artifact.
      const legacyId = await legacyMeeting();
      await service.shareTranscript(actor, legacyId);
      return legacyId;
    });
    await runAsTenant(teammate, async () => {
      const recents = await recentChatMeetings(prisma, { ...teammate, botId });
      expect(recents).toMatchObject([{ id: sessionId, status: "ready" }]);
      const catalog = await listChatTranscripts(prisma, { ...teammate, botId });
      expect(catalog.meetings).toMatchObject([{ meeting_id: sessionId }]);
      await expect(
        listChatTranscripts(prisma, { ...teammate, botId }, catalog.meetings[0]),
      ).resolves.toEqual({ meetings: [], next_before: null });
      const result = await readChatMeeting(prisma, { ...teammate, botId }, sessionId, 0);
      const artifact = await prisma.artifact.findUniqueOrThrow({
        where: { meetingSessionId: sessionId },
      });
      const bytes = await artifactStore.get(
        artifact.storageKey,
        createAdapterContext(teammate, botId, "read-meeting-file"),
      );
      expect(Buffer.from(bytes).toString("utf8")).toBe(result?.transcript);
      expect(result?.transcript).toContain("Alex Rivera");
      await expect(
        service.deleteTranscript({ ...actor, ...teammate }, sessionId),
      ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    });
    await runAsTenant(outsider, async () => {
      await expect(listChatTranscripts(prisma, { ...outsider, botId })).resolves.toEqual({
        meetings: [],
        next_before: null,
      });
      await expect(
        prisma.meetingSession.findUnique({ where: { id: sessionId } }),
      ).resolves.toBeNull();
      await expect(
        prisma.artifact.findUnique({ where: { meetingSessionId: sessionId } }),
      ).resolves.toBeNull();
    });
    await runAsTenant(actor, async () => {
      await service.deleteTranscript(actor, sessionId);
      await expect(
        prisma.artifact.findUnique({ where: { meetingSessionId: sessionId } }),
      ).resolves.toBeNull();
      await expect(readChatMeeting(prisma, { ...actor, botId }, sessionId, 0)).resolves.toBeNull();
    });
    const privateSession = await runAsTenant(actor, async () => {
      const id = await legacyMeeting();
      expect((await service.transcript(actor, id)).artifactAvailable).toBe(false);
      expect(await recentChatMeetings(prisma, { ...actor, botId })).toEqual([]);
      return id;
    });
    await runAsTenant(teammate, () =>
      expect(
        prisma.meetingSession.findUnique({ where: { id: privateSession } }),
      ).resolves.toBeNull(),
    );
    await runAsTenant(actor, async () => {
      await service.shareTranscript(actor, privateSession);
      await service.shareTranscript(actor, privateSession);
      expect(await prisma.artifact.count({ where: { meetingSessionId: privateSession } })).toBe(1);
    });
    await runAsTenant(teammate, () =>
      expect(
        readChatMeeting(prisma, { ...teammate, botId }, privateSession, 0),
      ).resolves.toMatchObject({
        transcript: expect.stringContaining("Alex Rivera"),
      }),
    );
    await runAsTenant(teammate, () =>
      prisma.artifact.delete({ where: { meetingSessionId: privateSession } }),
    );
    await runAsTenant(actor, async () => {
      expect((await service.transcript(actor, privateSession)).artifactAvailable).toBe(false);
      await service.shareTranscript(actor, privateSession);
      expect((await service.transcript(actor, privateSession)).artifactAvailable).toBe(true);
    });
  });
});
