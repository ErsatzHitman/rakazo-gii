import type { MessageBlock } from "@rakazo/contracts";
import type { NodeKey } from "@rakazo/core";
import { nodeId, UNBUILT_LINE_TEXT } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import type { LogLeaf, ThreadLogReader } from "./zoom.js";
import { dateOfMessage, ZOOM_PAGE_CHARS, zoomLog } from "./zoom.js";

const text = (value: string): MessageBlock => ({ kind: "text", text: value });
const at = (second: number) => new Date(Date.UTC(2027, 0, 1, 9, 0, second));

function leaf(index: number, role: string, blocks: MessageBlock[], toolHistory?: string): LogLeaf {
  return {
    index,
    seq: index,
    createdAt: at(index),
    message: {
      id: `message-${index}`,
      threadId: "thread-1",
      role,
      blocks,
      authorUserId: null,
      clientNonce: null,
      toolHistory: toolHistory ?? null,
    },
  };
}

/** Eight messages: the node texts of the first four are built, the rest are not. */
function fakeReader(
  leaves: LogLeaf[],
  built: Record<string, string> = {},
  chats: Record<string, LogLeaf[]> = {},
  speaker: string | undefined = undefined,
) {
  const calls = { nodeTexts: [] as string[][], specialist: [] as Array<number | undefined> };
  const reader: ThreadLogReader = {
    leafCount: async () => leaves.length,
    leaf: async (index) => leaves[index],
    speakerOf: async () => speaker,
    nodeTexts: async (keys: readonly NodeKey[]) => {
      calls.nodeTexts.push(keys.map(nodeId));
      return new Map(
        keys.flatMap((key) =>
          built[nodeId(key)] ? [[nodeId(key), built[nodeId(key)]!] as const] : [],
        ),
      );
    },
    specialistChat: async (name, beforeSeq) => {
      calls.specialist.push(beforeSeq);
      const chat = chats[name.toLowerCase()];
      return chat?.map((entry) => entry.message);
    },
  };
  return { reader, calls };
}

const conversation = [
  leaf(0, "user", [text("Plan the launch")]),
  leaf(1, "bot", [text("Drafting the plan")]),
  leaf(2, "user", [text("Add pricing")]),
  leaf(3, "bot", [text("Done")]),
  leaf(4, "user", [text("What about the logo?")]),
  leaf(5, "bot", [text("Two options")]),
  leaf(6, "user", [text("Take the first")]),
  leaf(7, "bot", [text("Noted")]),
];
const scope = { toolCalls: true };

describe("zoom", () => {
  it("opens a line into the two lines of n/2 under it, an unbuilt one as the placeholder", async () => {
    const { reader } = fakeReader(conversation, { "1:0": "user: plan. agent: draft" });
    expect(await zoomLog(reader, scope, { id: 0, n: 4 })).toEqual({
      result: {
        id: 0,
        n: 4,
        lines: ["0+2|user: plan. agent: draft", `2+2|${UNBUILT_LINE_TEXT}`],
      },
    });
  });

  it("gives n = 1 the message whole, with its author", async () => {
    const { reader } = fakeReader(conversation);
    expect(await zoomLog(reader, scope, { id: 2, n: 1 })).toEqual({
      result: { id: 2, author: "user", text: "user: Add pricing", page: 0, pages: 1 },
    });
    expect(await zoomLog(reader, scope, { id: 3, n: 1 })).toMatchObject({
      result: { author: "agent", text: "agent: Done" },
    });
  });

  it("lists the files of a message and hands them back to be copied", async () => {
    const file: MessageBlock = {
      kind: "file",
      artifactId: "artifact-1",
      name: "plan.pdf",
      mimeType: "application/pdf",
      size: 1200,
    };
    const { reader } = fakeReader([leaf(0, "user", [text("Here"), file])]);
    expect(await zoomLog(reader, scope, { id: 0, n: 1 })).toEqual({
      result: {
        id: 0,
        author: "user",
        text: "user: Here\n[file: plan.pdf (application/pdf, 1200 bytes)]",
        page: 0,
        pages: 1,
      },
      files: [file],
    });
  });

  it("credits a user message to who wrote it in a space several people share", async () => {
    const { reader } = fakeReader([leaf(0, "user", [text("Ship it")])], {}, {}, "Ana");
    expect(await zoomLog(reader, scope, { id: 0, n: 1 })).toMatchObject({
      result: { text: "user (Ana): Ship it" },
    });
  });

  it("shows a reply's tool calls only when the run may see them", async () => {
    const toolHistory = JSON.stringify({
      steps: [{ tool: "web_search", calls: [{ arguments: '{"q":"prices"}', result: "3 hits" }] }],
    });
    const reply = leaf(
      0,
      "bot",
      [{ kind: "steps", steps: [{ label: "Web search", count: 1 }] }, text("Found it")],
      toolHistory,
    );
    const { reader } = fakeReader([reply]);
    const shown = (await zoomLog(reader, { toolCalls: true }, { id: 0, n: 1 })) as {
      result: { text: string };
    };
    expect(shown.result.text).toContain('tool: web_search({"q":"prices"})');
    expect(shown.result.text).toContain("echo: 3 hits");
    const hidden = (await zoomLog(reader, { toolCalls: false }, { id: 0, n: 1 })) as {
      result: { text: string };
    };
    expect(hidden.result.text).not.toContain("3 hits");
    expect(hidden.result.text).toContain("Found it");
  });

  it("pages a message longer than a result, so the pages join into the whole message", async () => {
    const long = "word ".repeat(5000);
    const { reader } = fakeReader([leaf(0, "user", [text(long)])]);
    const first = (await zoomLog(reader, scope, { id: 0, n: 1 })) as {
      result: { text: string; pages: number };
    };
    expect(first.result.pages).toBe(Math.ceil(`user: ${long}`.length / ZOOM_PAGE_CHARS));
    const pages = [first.result.text];
    for (let page = 1; page < first.result.pages; page += 1) {
      const next = (await zoomLog(reader, scope, { id: 0, n: 1, page })) as {
        result: { text: string };
      };
      pages.push(next.result.text);
    }
    expect(pages.join("")).toBe(`user: ${long}`);
    expect(await zoomLog(reader, scope, { id: 0, n: 1, page: first.result.pages })).toEqual({
      error: expect.stringContaining("no page"),
    });
  });

  it.each([
    [1, 2],
    [3, 2],
    [0, 3],
    [2, 4],
    [-1, 1],
    [0.5, 1],
  ])("refuses %s+%s, which is not a line of the tree", async (id, n) => {
    const { reader } = fakeReader(conversation);
    expect(await zoomLog(reader, scope, { id, n })).toEqual({
      error: expect.stringContaining("not a line"),
    });
  });

  it("refuses a message or a line that reaches past the log", async () => {
    const { reader } = fakeReader(conversation);
    expect(await zoomLog(reader, scope, { id: 8, n: 1 })).toEqual({
      error: expect.stringContaining("no message 8"),
    });
    // 4+8 would hold messages that do not exist yet, so it is not a built line.
    expect(await zoomLog(reader, scope, { id: 0, n: 16 })).toEqual({
      error: expect.stringContaining("reaches past"),
    });
  });

  it("never opens what lies past the limit of its scope, however it is named", async () => {
    const { reader } = fakeReader(conversation, { "1:2": "user: logo", "1:3": "user: pick" });
    const limited = { ...scope, leafLimit: 4, seqLimit: 4 };
    expect(await zoomLog(reader, limited, { id: 3, n: 1 })).toMatchObject({ result: {} });
    expect(await zoomLog(reader, limited, { id: 4, n: 1 })).toHaveProperty("error");
    expect(await zoomLog(reader, limited, { id: 4, n: 4 })).toHaveProperty("error");
    // A line that begins inside the limit but ends after it would tell what comes after.
    expect(await zoomLog(reader, limited, { id: 0, n: 8 })).toHaveProperty("error");
    expect(await zoomLog(reader, limited, { id: 0, n: 4 })).toHaveProperty("result");
  });

  it("gives a specialist's chat by name, from before the limit only", async () => {
    const chat = [leaf(0, "user", [text("Find prices")]), leaf(1, "bot", [text("Found three")])];
    const { reader, calls } = fakeReader(conversation, {}, { scout: chat });
    expect(await zoomLog(reader, { ...scope, seqLimit: 6 }, { agent: " Scout " })).toEqual({
      result: {
        agent: "Scout",
        text: "user: Find prices\n\nagent: Found three",
        page: 0,
        pages: 1,
      },
    });
    expect(calls.specialist).toEqual([6]);
    expect(await zoomLog(reader, scope, { agent: "Nobody" })).toEqual({
      error: "No specialist named Nobody worked in this conversation.",
    });
  });

  it("needs a line or a specialist, not neither", async () => {
    const { reader } = fakeReader(conversation);
    expect(await zoomLog(reader, scope, {})).toHaveProperty("error");
    expect(await zoomLog(reader, scope, { id: 0 })).toHaveProperty("error");
  });
});

describe("date", () => {
  it("gives the date and time of a message in the user's time zone", async () => {
    const { reader } = fakeReader(conversation);
    expect(await dateOfMessage(reader, {}, 2, "Asia/Tokyo")).toEqual({
      id: 2,
      date: "Friday, 2027-01-01 18:00 (UTC+09:00) (Asia/Tokyo), 2027-01-01T09:00:02Z (UTC)",
    });
  });

  it("falls back to UTC for a missing or unusable time zone", async () => {
    const { reader } = fakeReader(conversation);
    const utc = { id: 0, date: "2027-01-01T09:00:00Z (UTC)" };
    expect(await dateOfMessage(reader, {}, 0, null)).toEqual(utc);
    expect(await dateOfMessage(reader, {}, 0, "Not/AZone")).toEqual(utc);
  });

  it("refuses a message that is not in the log or past the limit of the scope", async () => {
    const { reader } = fakeReader(conversation);
    expect(await dateOfMessage(reader, {}, 8, null)).toHaveProperty("error");
    expect(await dateOfMessage(reader, { leafLimit: 4 }, 4, null)).toHaveProperty("error");
    expect(await dateOfMessage(reader, { leafLimit: 4 }, 3, null)).toHaveProperty("date");
  });
});
