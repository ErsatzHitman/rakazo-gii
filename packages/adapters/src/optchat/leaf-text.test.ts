import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { LogMessage } from "./leaf-text.js";
import { leafSource } from "./leaf-text.js";

function message(role: string, blocks: MessageBlock[], extra: Partial<LogMessage> = {}) {
  return {
    id: "message-1",
    threadId: "thread-1",
    role,
    blocks,
    authorUserId: null,
    clientNonce: null,
    ...extra,
  } satisfies LogMessage;
}

const text = (value: string): MessageBlock => ({ kind: "text", text: value });

describe("leafSource", () => {
  it("tags a message by its kind and names the speaker in a space several people share", () => {
    expect(leafSource(message("user", [text("Ship it")]))?.text).toBe("user: Ship it");
    expect(leafSource(message("user", [text("Ship it")]), { speaker: "Ana" })?.text).toBe(
      "user (Ana): Ship it",
    );
    expect(leafSource(message("bot", [text("Done")]))?.text).toBe("agent: Done");
    expect(leafSource(message("system", [text("Paused")]))?.text).toBe("note: Paused");
  });

  it("mentions an attachment by its name", () => {
    const image: MessageBlock = {
      kind: "image",
      artifactId: "artifact-1",
      mimeType: "image/png",
      name: "chart.png",
    };
    expect(leafSource(message("user", [text("Look"), image]))?.text).toBe(
      "user: Look\n[image: chart.png]",
    );
  });

  it("tells a reply's tool steps by their labels, as every member of the conversation sees them", () => {
    const source = leafSource(
      message("bot", [
        text("Let me look"),
        { kind: "steps", steps: [{ label: "Web search", count: 3, outcomes: { succeeded: 3 } }] },
        text("Found it"),
      ]),
    );
    expect(source?.text.startsWith("agent: Let me look\n")).toBe(true);
    expect(source?.text).toContain("Web search");
    expect(source?.text.endsWith("Found it")).toBe(true);
  });

  it("leaves out a message only some runs of the conversation read", () => {
    const channel: MessageBlock = {
      kind: "channel_message",
      provider: "slack",
      channelId: "channel-1",
      fromAddress: "ana@example.test",
      fromLabel: "Ana",
      text: "From the group",
    };
    expect(leafSource(message("user", [channel]))).toBeUndefined();
    expect(leafSource(message("user", [text("Hello"), channel]))).toBeUndefined();
    expect(leafSource(message("user", [], { blocks: "not a list" }))).toBeUndefined();
  });

  it("reads a specialist's card as its report, deferred while it works", () => {
    const card = (status: "running" | "completed" | "failed", result?: string): MessageBlock => ({
      kind: "subagent",
      agentId: "agent-1",
      name: "Scout",
      task: "Find prices",
      status,
      ...(result === undefined ? {} : { result }),
    });

    expect(leafSource(message("bot", [card("running")]))?.deferred).toBe(true);
    expect(leafSource(message("bot", [card("completed", "Cheapest is 9")]))).toEqual({
      text: "work: [Scout] report: Cheapest is 9",
      deferred: false,
    });
    expect(leafSource(message("bot", [card("failed", "stopped")]))?.text).toBe(
      "work: [Scout] report (stopped): ",
    );
    expect(leafSource(message("bot", [card("failed", "No access")]))?.text).toBe(
      "work: [Scout] report (failed): No access",
    );
  });

  it("redacts secrets and skips a message that reads as nothing", () => {
    expect(
      leafSource(message("user", [text("token hunter2xyz here")]), { secrets: ["hunter2xyz"] })
        ?.text,
    ).not.toContain("hunter2xyz");
    expect(leafSource(message("bot", [{ kind: "steps", steps: [] }]))).toBeUndefined();
  });
});
