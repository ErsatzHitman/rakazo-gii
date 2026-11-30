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
    toolHistory: null,
    ...extra,
  } satisfies LogMessage;
}

const text = (value: string): MessageBlock => ({ kind: "text", text: value });
const lines = (value: string | undefined) => value?.split("\n");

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

  it("folds a reply's kept tool calls into tool and echo lines, with the output clipped", () => {
    const longOutput = `${"a".repeat(20_000)}${"z".repeat(20_000)}`;
    const toolHistory = JSON.stringify({
      steps: [
        {
          tool: "web_search",
          calls: [
            { arguments: '{"q":"rakazo"}', result: "3 hits" },
            { arguments: '{"q":"missing"}', result: "no such page", failed: true },
          ],
        },
        { tool: "read_file", calls: [{ arguments: '{"path":"a.txt"}', result: longOutput }] },
      ],
    });
    const source = leafSource(
      message(
        "bot",
        [
          text("Let me look"),
          { kind: "steps", steps: [{ label: "Web search", count: 2 }] },
          { kind: "steps", steps: [{ label: "Read file", count: 1 }] },
          text("Found it"),
        ],
        { toolHistory },
      ),
    );

    const parts = lines(source?.text) ?? [];
    expect(parts.slice(0, 5)).toEqual([
      "agent: Let me look",
      'tool: web_search({"q":"rakazo"})',
      "echo: 3 hits",
      'tool: web_search({"q":"missing"})',
      "echo (failed): no such page",
    ]);
    expect(parts[5]).toBe('tool: read_file({"path":"a.txt"})');
    const echo = parts[6] ?? "";
    expect(echo).toBe(`echo: ${"a".repeat(15_000)}${"z".repeat(15_000)}`);
    expect(parts.at(-1)).toBe("agent: Found it");
  });

  it("names a step whose calls were not kept by its label and outcome", () => {
    const source = leafSource(
      message("bot", [
        { kind: "steps", steps: [{ label: "Web search", count: 3, outcomes: { succeeded: 3 } }] },
        text("Done"),
      ]),
    );
    expect(lines(source?.text)).toEqual(["tool: Web search x3 (succeeded)", "agent: Done"]);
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
