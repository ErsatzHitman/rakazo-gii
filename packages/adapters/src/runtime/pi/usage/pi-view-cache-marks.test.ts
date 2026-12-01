import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_CACHE_MARKERS,
  markView,
  pinnedViewText,
  VIEW_BLOCK_LINES,
  viewBlocks,
  withViewCacheMarks,
} from "./pi-view-cache-marks.js";

const view = (lines: number) =>
  `<chat>\n${Array.from({ length: lines }, (_, index) => `${index}+1|line ${index}\n`).join("")}</chat>`;

const marker = { type: "ephemeral" };
const text = (value: string, mark = false) => ({
  type: "text",
  text: value,
  ...(mark ? { cache_control: marker } : {}),
});
/** What Pi sends for the messages protocol: the system and the request's end are marked. */
const anthropicPayload = (memory: string) => ({
  system: [text("system", true)],
  tools: [{ name: "zoom" }],
  messages: [
    { role: "user", content: memory },
    { role: "user", content: [text("question", true)] },
  ],
});

const markedTexts = (payload: unknown) =>
  JSON.stringify(payload).match(/"text":"[^"]*"(?=,"cache_control")/g);

describe("viewBlocks", () => {
  it("cuts the view into blocks of four lines that join back into it", () => {
    const cut = viewBlocks(view(10))!;
    expect(cut.blocks.join("")).toBe(view(10));
    expect(cut.blocks).toHaveLength(3);
    expect(cut.blocks[0]).toBe(`<chat>\n${view(4).slice(7, -7)}`);
    expect(cut.marked).toBe(1);
    expect(cut.blocks[2]).toBe(`8+1|line 8\n9+1|line 9\n</chat>`);
  });

  it("keeps earlier blocks identical as the view grows by lines", () => {
    const shorter = viewBlocks(view(9))!;
    const longer = viewBlocks(view(14))!;
    expect(longer.blocks.slice(0, shorter.marked + 1)).toEqual(
      shorter.blocks.slice(0, shorter.marked + 1),
    );
    expect(longer.marked).toBeGreaterThan(shorter.marked);
  });

  it("has no whole block below four lines, and no block for text that is not a view", () => {
    expect(viewBlocks(view(VIEW_BLOCK_LINES - 1))).toBeUndefined();
    expect(viewBlocks("hello\nthere\n")).toBeUndefined();
  });
});

describe("markView", () => {
  it("marks the last whole block, in a message that holds the view as text", () => {
    const marked = markView(anthropicPayload(view(10)), view(10)) as ReturnType<
      typeof anthropicPayload
    >;
    const content = marked.messages[0]!.content as unknown as Array<Record<string, unknown>>;
    expect(content.map((part) => part.text).join("")).toBe(view(10));
    expect(content.map((part) => "cache_control" in part)).toEqual([false, true, false]);
    expect(content[1]?.cache_control).toEqual(marker);
    // The request's own markers stay where Pi put them.
    expect(marked.system[0]).toEqual(text("system", true));
    expect(marked.messages[1]).toEqual({ role: "user", content: [text("question", true)] });
  });

  it("splits a text part of a message with several parts and keeps the rest in order", () => {
    const payload = {
      ...anthropicPayload(""),
      messages: [{ role: "user", content: [text("before"), text(view(8)), text("after")] }],
    };
    const marked = markView(payload, view(8)) as typeof payload;
    const texts = (marked.messages[0]!.content as Array<{ text: string }>).map((part) => part.text);
    expect(texts[0]).toBe("before");
    expect(texts.at(-1)).toBe("after");
    expect(texts.slice(1, -1).join("")).toBe(view(8));
  });

  it("never exceeds the provider's marker limit", () => {
    const payload = anthropicPayload(view(8));
    payload.tools = [{ name: "a", ...{ cache_control: marker } } as never];
    payload.system = [text("one", true), text("two", true)];
    expect(JSON.stringify(payload).match(/cache_control/g)).toHaveLength(MAX_CACHE_MARKERS);
    expect(markView(payload, view(8))).toBeUndefined();
    payload.system = [text("one", true)];
    const marked = markView(payload, view(8));
    expect(JSON.stringify(marked).match(/cache_control/g)).toHaveLength(MAX_CACHE_MARKERS);
  });

  it("adds nothing when the request has no marker, because caching was turned off", () => {
    const payload = { system: [text("system")], messages: [{ role: "user", content: view(8) }] };
    expect(markView(payload, view(8))).toBeUndefined();
  });

  it("leaves a request alone that does not carry the view", () => {
    expect(markView(anthropicPayload("other"), view(8))).toBeUndefined();
    expect(markView("not a payload", view(8))).toBeUndefined();
  });

  it("works on the chat completions shape with Anthropic-style markers", () => {
    const payload = {
      messages: [
        { role: "system", content: [text("system", true)] },
        { role: "user", content: view(12) },
        { role: "user", content: [text("question", true)] },
      ],
      tools: [],
    };
    const marked = markView(payload, view(12)) as typeof payload;
    const content = marked.messages[1]!.content as unknown as Array<Record<string, unknown>>;
    expect(content).toHaveLength(4);
    expect(markedTexts(marked)).toHaveLength(3);
  });
});

describe("withViewCacheMarks", () => {
  const model = (api: string, compat?: object) =>
    ({ api, compat }) as unknown as Pick<Model<Api>, "api" | "compat">;
  const run = async (options: SimpleStreamOptions, payload: unknown) =>
    options.onPayload?.(payload, {} as Model<Api>);

  it("marks for the messages protocol and for chat completions that use Anthropic-style markers", async () => {
    for (const target of [
      model("anthropic-messages"),
      model("openai-completions", { cacheControlFormat: "anthropic" }),
    ]) {
      const options = withViewCacheMarks(target, view(8), {});
      const marked = await run(options, anthropicPayload(view(8)));
      expect(JSON.stringify(marked).match(/cache_control/g)).toHaveLength(3);
    }
  });

  it("leaves other protocols to cache the growing prefix themselves", () => {
    const options = { cacheRetention: "short" } as SimpleStreamOptions;
    for (const target of [
      model("openai-responses"),
      model("openai-completions"),
      model("google-generative-ai"),
    ])
      expect(withViewCacheMarks(target, view(8), options)).toBe(options);
    expect(withViewCacheMarks(model("anthropic-messages"), undefined, options)).toBe(options);
  });

  it("runs after a hook already set, on the payload that hook returned", async () => {
    const replaced = { ...anthropicPayload(view(8)), extra: true };
    const previous = vi.fn(async () => replaced);
    const options = withViewCacheMarks(model("anthropic-messages"), view(8), {
      onPayload: previous,
    });
    const result = (await run(options, anthropicPayload(view(8)))) as typeof replaced;
    expect(previous).toHaveBeenCalledOnce();
    expect(result.extra).toBe(true);
    expect(JSON.stringify(result).match(/cache_control/g)).toHaveLength(3);
  });

  it("returns what the earlier hook returned when there is nothing to mark", async () => {
    const options = withViewCacheMarks(model("anthropic-messages"), view(8), {
      onPayload: async () => undefined,
    });
    expect(await run(options, anthropicPayload("other"))).toBeUndefined();
  });
});

describe("pinnedViewText", () => {
  it("reads the pinned message, as text", () => {
    const messages = [
      { role: "user", content: "hello", timestamp: 0 },
      { role: "user", content: view(5), timestamp: 0, rakazoPinned: true },
    ];
    expect(pinnedViewText({ messages } as never)).toBe(view(5));
    expect(pinnedViewText({ messages: messages.slice(0, 1) } as never)).toBeUndefined();
  });
});
