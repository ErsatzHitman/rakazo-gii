import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { replyWithToolCalls } from "./reply-tool-text.js";

const text = (value: string): MessageBlock => ({ kind: "text", text: value });
const reply = (blocks: MessageBlock[], toolHistory: string | null) => ({
  id: "message-1",
  threadId: "thread-1",
  role: "bot",
  blocks,
  authorUserId: null,
  clientNonce: null,
  toolHistory,
});

describe("replyWithToolCalls", () => {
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
    const lines = replyWithToolCalls(
      reply(
        [
          text("Let me look"),
          { kind: "steps", steps: [{ label: "Web search", count: 2 }] },
          { kind: "steps", steps: [{ label: "Read file", count: 1 }] },
          text("Found it"),
        ],
        toolHistory,
      ),
    )?.split("\n");

    expect(lines?.slice(0, 5)).toEqual([
      "agent: Let me look",
      'tool: web_search({"q":"rakazo"})',
      "echo: 3 hits",
      'tool: web_search({"q":"missing"})',
      "echo (failed): no such page",
    ]);
    expect(lines?.[5]).toBe('tool: read_file({"path":"a.txt"})');
    expect(lines?.[6]).toBe(`echo: ${"a".repeat(15_000)}${"z".repeat(15_000)}`);
    expect(lines?.at(-1)).toBe("agent: Found it");
  });

  it("names a step whose calls were not kept by its label and outcome", () => {
    const toolHistory = JSON.stringify({ steps: [] });
    expect(
      replyWithToolCalls(
        reply(
          [
            {
              kind: "steps",
              steps: [{ label: "Web search", count: 3, outcomes: { succeeded: 3 } }],
            },
            text("Done"),
          ],
          toolHistory,
        ),
      )?.split("\n"),
    ).toEqual(["tool: Web search x3 (succeeded)", "agent: Done"]);
  });

  it("is nothing for a reply without kept tool history, and for what is not a reply", () => {
    expect(replyWithToolCalls(reply([text("Hi")], null))).toBeUndefined();
    expect(replyWithToolCalls({ ...reply([text("Hi")], "{}"), role: "user" })).toBeUndefined();
  });
});
