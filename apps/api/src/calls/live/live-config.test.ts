import { SCRIPTED_LIVE_CAPABILITIES } from "@rakazo/adapters";
import { describe, expect, it, vi } from "vitest";
import {
  buildLiveSessionConfig,
  liveEndUserKey,
  liveEndUserRef,
  loadCallRecap,
} from "./live-config.js";

const limits = { maxSessionSeconds: 900, idleTimeoutSeconds: 60, standbyMaxSeconds: 120 };
function target(capabilities = SCRIPTED_LIVE_CAPABILITIES) {
  return {
    model: "scripted-live",
    voiceId: "alloy-test",
    limits,
    descriptor: {
      id: "scripted",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities,
    },
  };
}
const facts = { botName: "Pat", localTime: "Monday 09:00", resumed: false };

describe("live session config", () => {
  it("keeps the instructions identical across calls and puts per-call facts elsewhere", () => {
    const first = buildLiveSessionConfig(target(), facts);
    const second = buildLiveSessionConfig(target(), {
      botName: "Robin",
      language: "fr",
      localTime: "Tuesday 18:30",
      resumed: true,
      recap: "Member: hello",
    });
    expect(second.instructions).toBe(first.instructions);
    expect(first.instructions).not.toContain("Pat");
    expect(second.sessionFacts).toContain("Robin");
    expect(second.sessionFacts).toContain("Member: hello");
    expect(first.sessionFacts).not.toContain("resumed");
  });

  it("offers the stop tool only to a provider whose model can call it", () => {
    const names = (capabilities = SCRIPTED_LIVE_CAPABILITIES) =>
      buildLiveSessionConfig(target(capabilities), facts).tools.map((tool) => tool.name);
    expect(names()).toContain("stop_work");
    expect(names({ ...SCRIPTED_LIVE_CAPABILITIES, stopTool: false })).not.toContain("stop_work");
    expect(names({ ...SCRIPTED_LIVE_CAPABILITIES, stopTool: false })).toContain("delegate");
  });

  it("takes the model, voice and limits from the resolved target", () => {
    expect(buildLiveSessionConfig(target(), facts)).toMatchObject({
      model: "scripted-live",
      voiceId: "alloy-test",
      idleTimeoutSeconds: 60,
      maxSessionSeconds: 900,
    });
  });
});

describe("live end-user reference", () => {
  it("is stable per member, differs between members and never contains the id", () => {
    const key = liveEndUserKey("test-encryption-key");
    const ref = liveEndUserRef(key, "user-1");
    expect(liveEndUserRef(key, "user-1")).toBe(ref);
    expect(liveEndUserRef(key, "user-2")).not.toBe(ref);
    expect(ref).not.toContain("user-1");
    expect(liveEndUserRef(liveEndUserKey("another-key"), "user-1")).not.toBe(ref);
  });
});

describe("loadCallRecap", () => {
  const block = (text: string) => [{ kind: "text", text }];
  const row = (seq: number, role: string, text: string) => ({
    id: `m${seq}`,
    seq,
    role,
    blocks: block(text),
  });

  it("is empty when the call produced no message", async () => {
    const prisma = { message: { findMany: vi.fn().mockResolvedValue([]) } };
    expect(await loadCallRecap(prisma as never, "thread", "call")).toBeUndefined();
    expect(prisma.message.findMany).toHaveBeenCalledOnce();
  });

  it("joins the call's words and the bot's replies in order, each line capped", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([row(5, "user", "Check my calendar")])
      .mockResolvedValueOnce([row(7, "bot", "x".repeat(400)), row(6, "bot", "Looking now")]);
    const recap = await loadCallRecap({ message: { findMany } } as never, "thread", "call-1");
    expect(findMany.mock.calls[0]![0].where.clientNonce.startsWith).toContain("call-1");
    expect(recap?.startsWith("Member: Check my calendar Bot: Looking now Bot: ")).toBe(true);
    expect(recap!.length).toBeLessThan(400);
  });
});
