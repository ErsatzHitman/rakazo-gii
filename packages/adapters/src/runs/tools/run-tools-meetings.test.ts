import { describe, expect, it, vi } from "vitest";
import type {
  MeetingVaultRequest,
  MeetingVaultResult,
} from "../../meetings/meeting-vault-protocol.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { meetingTranscript } from "./run-tools-meetings.js";

const scope = { userId: "owner", botId: "assistant", spaceId: "space" };
const meeting = {
  id: "meeting",
  localDeviceId: "laptop",
  closedAt: new Date("2026-02-10T12:00:00Z"),
};
const speech = { speaker: "Sam", startMs: 65_120, text: "Confirm the budget by Friday." };
const name = "read_meeting_transcript";

function fixture(reply: MeetingVaultResult = { kind: "missing" }) {
  const findMany = vi.fn().mockResolvedValue([]);
  const findFirst = vi.fn().mockResolvedValue(null);
  const count = vi.fn().mockResolvedValue(1);
  const receivedOutsideMessage = vi.fn().mockResolvedValue(false);
  const request = vi.fn(async function* (
    _owner: string,
    _request: MeetingVaultRequest,
    _signal: AbortSignal,
    _device: string,
  ) {
    yield reply;
  });
  const ctx = {
    run: scope,
    source: { meetingChat: "personal" },
    tools: { offered: [{ name }] },
    trust: { receivedOutsideMessage },
    context: { signal: new AbortController().signal },
    deps: {
      prisma: { meetingSession: { findFirst, findMany }, space: { count } },
      userDevices: { request },
    },
    secrets: [],
  } as unknown as RunContext;
  const finish = vi.fn(async (result: unknown) => result);
  const call = (args: Record<string, unknown>, executionId = "read") =>
    meetingTranscript(ctx, { name, args, executionId, applied: {}, finish } as unknown as ToolCall);
  return { ctx, call, count, receivedOutsideMessage, request, findFirst, findMany, finish };
}

describe("personal transcript recall", () => {
  it("lists personal metadata alongside shared meetings without exposing device IDs", async () => {
    const f = fixture();
    f.findMany.mockResolvedValueOnce([
      { ...meeting, platform: "zoom", shareTranscript: false },
      { ...meeting, id: "shared", platform: "zoom", shareTranscript: true },
    ]);
    const result = await f.call({});
    expect(result).toEqual({
      meetings: [
        {
          meeting_id: meeting.id,
          ended_at: meeting.closedAt.toISOString(),
          platform: "zoom",
          personal: true,
        },
        { meeting_id: "shared", ended_at: meeting.closedAt.toISOString(), platform: "zoom" },
      ],
      next_before: null,
    });
    expect(f.request).not.toHaveBeenCalled();
  });

  it("only sends scoped IDs to the pinned desktop and drops a meeting deleted during search", async () => {
    const f = fixture({
      kind: "results",
      hits: [
        { ...speech, meetingId: "deleted", text: "Deleted speech" },
        { ...speech, meetingId: meeting.id },
      ],
    });
    f.findMany
      .mockResolvedValueOnce([meeting, { ...meeting, id: "deleted" }])
      .mockResolvedValueOnce([meeting]);
    const result = await f.call({ query: "budget", userId: "someone", deviceId: "other" });
    expect(f.findMany.mock.calls[0]![0].where).toMatchObject({
      ...scope,
      status: "ready",
      shareTranscript: false,
      transcript: null,
      localDeviceId: { not: null },
    });
    expect(f.request).toHaveBeenCalledWith(
      "owner",
      {
        ...scope,
        method: "meetingVault",
        operation: {
          kind: "search",
          query: "budget",
          meetingIds: ["meeting", "deleted"],
          limit: expect.any(Number),
        },
      },
      expect.any(AbortSignal),
      "laptop",
    );
    expect(f.findMany.mock.calls[1]![0].where).toMatchObject({
      ...scope,
      id: { in: ["deleted", "meeting"] },
    });
    expect(result).toMatchObject({
      untrusted: true,
      hits: [
        {
          meeting_id: meeting.id,
          ended_at: meeting.closedAt.toISOString(),
          speaker: "Sam",
          timestamp: "1:05",
          text: speech.text,
        },
      ],
    });
    expect(f.finish).toHaveBeenCalledWith({ notice: expect.any(String) });
  });

  it("keeps a long turn out of the model context and preserves its citation when continuing", async () => {
    const f = fixture({
      kind: "transcript",
      turns: [{ ...speech, text: `${"x".repeat(479)}😀 ending` }],
    });
    f.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(meeting)
      .mockResolvedValueOnce(meeting);
    const first = await f.call({ meeting_id: meeting.id });
    expect(first).toMatchObject({
      passages: [{ timestamp: "1:05", text: "x".repeat(479) }],
      next_offset: 479,
    });
    f.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(meeting)
      .mockResolvedValueOnce(meeting);
    await expect(f.call({ meeting_id: meeting.id, offset: 479 })).resolves.toMatchObject({
      passages: [{ timestamp: "1:05", speaker: "Sam", text: "😀 ending" }],
      next_offset: null,
    });
  });

  it("does not ask a device about an unknown meeting", async () => {
    const f = fixture();
    await expect(f.call({ meeting_id: "foreign" })).resolves.toHaveProperty("error");
    expect(f.request).not.toHaveBeenCalled();
  });

  it("rejects hits from the previous device after a meeting changes devices", async () => {
    const f = fixture({ kind: "results", hits: [{ ...speech, meetingId: meeting.id }] });
    f.findMany
      .mockResolvedValueOnce([meeting])
      .mockResolvedValueOnce([{ ...meeting, localDeviceId: "other" }]);
    await expect(f.call({ query: "budget", meeting_id: meeting.id })).resolves.toMatchObject({
      hits: [],
      incomplete: true,
    });
  });

  it("excludes personal metadata when the Space has become shared", async () => {
    const f = fixture();
    f.count.mockResolvedValue(0);
    await f.call({});
    expect(f.findMany.mock.calls[0]![0].where.AND[0]).toMatchObject({
      shareTranscript: true,
      localDeviceId: null,
    });
    await expect(f.call({ query: "budget" })).resolves.toHaveProperty("error");
    expect(f.findMany).toHaveBeenCalledTimes(1);
  });

  it("revokes access if outside steering arrives while the device is answering", async () => {
    const f = fixture({ kind: "transcript", turns: [speech] });
    f.receivedOutsideMessage.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    f.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(meeting)
      .mockResolvedValueOnce(meeting);
    await expect(f.call({ meeting_id: meeting.id })).resolves.toHaveProperty("error");
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.finish.mock.calls)).not.toContain(speech.text);
  });

  it("keeps personal search out of a helper sharing the owner's run", async () => {
    const f = fixture();
    await expect(
      f.call({ query: "budget" }, JSON.stringify(["pi-tool", "helper", "call"])),
    ).resolves.toHaveProperty("error");
    expect(f.findMany).not.toHaveBeenCalled();
  });

  it("still reads legacy shared transcripts without using a device", async () => {
    const f = fixture();
    f.ctx.source.meetingChat = "shared";
    f.findFirst.mockResolvedValueOnce({
      ...meeting,
      localDeviceId: null,
      transcript: JSON.stringify([speech]),
    });
    await expect(f.call({ meeting_id: meeting.id })).resolves.toMatchObject({
      ended_at: meeting.closedAt.toISOString(),
      transcript: `[1:05] Sam: ${speech.text}`,
    });
    expect(f.request).not.toHaveBeenCalled();
  });
});
