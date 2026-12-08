import type { Actor } from "@rakazo/contracts";
import { CALL_TRANSCRIPT_MAX_ENTRIES } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import { callMarkerClientNonce } from "../end-call.js";
import {
  endLiveCall,
  LIVE_TRANSCRIPT_ENTRY_MAX_CHARS,
  TranscriptRecorder,
} from "./live-transcript.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};
const target = { botId: "bot-1", threadId: "thread-1" };

describe("TranscriptRecorder", () => {
  function recorder() {
    let clock = Date.parse("2030-01-01T00:00:00.000Z");
    return new TranscriptRecorder({ now: () => (clock += 1000) });
  }

  it("keeps final turns with their time and the role the marker uses", () => {
    const transcript = recorder();
    transcript.final("user", "u1", "  hello there ");
    transcript.final("assistant", "a1", "hi, how can I help");

    expect(transcript.entries()).toEqual([
      { role: "user", text: "hello there", at: "2030-01-01T00:00:01.000Z" },
      { role: "bot", text: "hi, how can I help", at: "2030-01-01T00:00:02.000Z" },
    ]);
  });

  it("keeps the newest 200 turns, each cut at the stored bound", () => {
    const transcript = recorder();
    for (let index = 0; index < CALL_TRANSCRIPT_MAX_ENTRIES + 5; index += 1) {
      transcript.final("user", `u${index}`, `turn ${index}`);
    }
    transcript.final("assistant", "long", "x".repeat(LIVE_TRANSCRIPT_ENTRY_MAX_CHARS + 500));

    const entries = transcript.entries();
    expect(entries).toHaveLength(CALL_TRANSCRIPT_MAX_ENTRIES);
    expect(entries[0]?.text).toBe("turn 6");
    expect(entries.at(-1)?.text).toHaveLength(LIVE_TRANSCRIPT_ENTRY_MAX_CHARS);
  });

  it("replaces a repeated item and leaves out the user turns a delegate stored", () => {
    const transcript = recorder();
    transcript.final("user", "u1", "look into pricing");
    transcript.final("assistant", "a1", "on it");
    transcript.final("assistant", "a1", "on it, give me a moment");
    transcript.final("user", "u2", "thanks");
    transcript.omit(["u1", "a1"]);

    expect(transcript.entries().map((entry) => entry.text)).toEqual([
      "on it, give me a moment",
      "thanks",
    ]);
  });

  it("keeps nothing said while a secret is being asked for", () => {
    const transcript = recorder();
    transcript.final("user", "u1", "before");
    transcript.setSecretPending(true);
    transcript.final("user", "u2", "the password is hunter2");
    transcript.setSecretPending(false);
    transcript.final("assistant", "a1", "after");

    expect(transcript.entries().map((entry) => entry.text)).toEqual(["before", "after"]);
  });
});

describe("endLiveCall", () => {
  const marker = (block: Record<string, unknown> = {}) => ({
    id: "marker-1",
    blocks: [{ kind: "voice_call", callId: "call-1", title: "", farewell: "", ...block }],
  });

  const stash = (block: Record<string, unknown> = {}) => ({ ...marker(block), id: "stash-1" });
  const earlierTurns = [{ role: "user" as const, text: "earlier", at: "2030-01-01T00:00:00.000Z" }];

  function fixture(
    options: {
      userSpoke?: boolean;
      existing?: ReturnType<typeof marker>;
      stashed?: ReturnType<typeof stash>;
    } = {},
  ) {
    const { userSpoke = true, existing, stashed } = options;
    const created: Array<{ blocks: unknown }> = [];
    const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const tx = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 0),
      thread: { update: vi.fn().mockResolvedValue({ nextMessageSeq: 3, nextEventSeq: 5 }) },
      message: {
        findUnique: vi.fn().mockImplementation(async ({ where }) => {
          const nonce = where.threadId_clientNonce.clientNonce;
          if (nonce === callMarkerClientNonce("call-1")) return existing ?? null;
          return nonce === "call:call-1:stash" ? (stashed ?? null) : null;
        }),
        findFirst: vi.fn().mockResolvedValue(userSpoke ? { id: "utterance-1" } : null),
        create: vi.fn(async ({ data }: { data: { blocks: unknown } }) => {
          if (existing) throw Object.assign(new Error("unique"), { code: "P2002" });
          created.push({ blocks: data.blocks });
          return { id: "message-1" };
        }),
        update: vi.fn(async ({ data }: { data: { clientNonce?: string } }) => {
          if (existing && data.clientNonce === callMarkerClientNonce("call-1")) {
            throw Object.assign(new Error("unique"), { code: "P2002" });
          }
          return {};
        }),
        delete: vi.fn().mockResolvedValue({}),
      },
      event: {
        create: vi.fn(
          async ({ data }: { data: { type: string; payload: Record<string, unknown> } }) => {
            events.push({ type: data.type, payload: data.payload });
            return { seq: 4, threadId: "thread-1" };
          },
        ),
      },
      task: { create: vi.fn().mockResolvedValue({ id: "task-1" }) },
      run: {
        create: vi.fn().mockResolvedValue({ id: "run-1" }),
        findUnique: vi.fn().mockResolvedValue({ status: "queued", startedAt: null }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
    } as unknown as PrismaClient;
    const notify = vi.fn().mockResolvedValue(undefined);
    const deps = {
      prisma,
      events: { notify },
      jobs: { enqueue: vi.fn().mockResolvedValue(undefined) },
    } as unknown as RouterDeps;
    const transcript = new TranscriptRecorder({
      now: () => Date.parse("2030-01-01T00:01:00.000Z"),
    });
    transcript.final("user", "u1", "hello");
    transcript.final("assistant", "a1", "hi");
    return { deps, tx, created, events, notify, transcript };
  }

  it("writes the transcript once, with the marker", async () => {
    const { deps, tx, created, events, transcript } = fixture();

    await endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript });

    expect(created).toHaveLength(1);
    expect(created[0]?.blocks).toEqual([
      expect.objectContaining({
        kind: "voice_call",
        transcript: [
          expect.objectContaining({ role: "user", text: "hello" }),
          expect.objectContaining({ role: "bot", text: "hi" }),
        ],
      }),
    ]);
    expect(tx.message.update).not.toHaveBeenCalled();
    expect(events.map((event) => event.type)).not.toContain("thread.message.updated");
  });

  it("writes nothing when the call produced no user message", async () => {
    const { deps, tx, created, transcript } = fixture({ userSpoke: false });

    await expect(
      endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript }),
    ).resolves.toEqual({});

    expect(created).toEqual([]);
    expect(tx.message.update).not.toHaveBeenCalled();
  });

  it("adds the transcript to a marker another instance filed first", async () => {
    const { deps, tx, events, notify, transcript } = fixture({ existing: marker() });

    await endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript });

    expect(tx.message.update).toHaveBeenCalledOnce();
    const written = tx.message.update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: { blocks: Array<{ transcript?: unknown[] }> };
    };
    expect(written.where).toEqual({ id: "marker-1" });
    expect(written.data.blocks[0]?.transcript).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({
      type: "thread.message.updated",
      payload: { messageId: "marker-1", role: "bot", callId: "call-1" },
    });
    expect(notify).toHaveBeenCalledWith("thread-1", 4);
  });

  it("adds a resumed session's turns after those the hang-up already took from the stash", async () => {
    const { deps, tx, transcript } = fixture({ existing: marker({ transcript: earlierTurns }) });

    await endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript });

    const written = tx.message.update.mock.calls.at(-1)?.[0] as {
      data: { blocks: Array<{ transcript?: unknown[] }> };
    };
    expect(written.data.blocks[0]?.transcript).toEqual([...earlierTurns, ...transcript.entries()]);
  });

  it("folds a stash the marker could not take over into the marker, and removes it", async () => {
    const { deps, tx, transcript } = fixture({
      existing: marker(),
      stashed: stash({ transcript: earlierTurns }),
    });

    await endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript });

    const written = tx.message.update.mock.calls.at(-1)?.[0] as {
      where: { id: string };
      data: { blocks: Array<{ transcript?: unknown[] }> };
    };
    expect(written.where).toEqual({ id: "marker-1" });
    expect(written.data.blocks[0]?.transcript).toEqual([...earlierTurns, ...transcript.entries()]);
    expect(tx.message.delete).toHaveBeenCalledWith({ where: { id: "stash-1" } });
  });

  it("leaves a marker that already ends with the session's last turn alone", async () => {
    const { transcript } = fixture();
    const { deps, tx, notify } = fixture({
      existing: marker({ transcript: transcript.entries() }),
    });

    await endLiveCall(deps, actor, target, { callId: "call-1", recorder: transcript });

    expect(tx.message.update).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
