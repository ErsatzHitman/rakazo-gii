import type { Api, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { isRecord } from "@rakazo/core";

/** The provider accepts at most this many cache markers in one request. */
export const MAX_CACHE_MARKERS = 4;
/** Lines of the view per block: a marker caches the prefix up to its block, so small blocks lose little. */
export const VIEW_BLOCK_LINES = 4;

const VIEW_HEAD = "<chat>\n";
const VIEW_TAIL = "</chat>";

/** Whether the request carries Anthropic-style `cache_control` markers. Others cache the growing prefix on their own. */
function usesCacheMarkers(model: Pick<Model<Api>, "api" | "compat">): boolean {
  if (model.api === "anthropic-messages") return true;
  const compat = model.compat;
  return (
    model.api === "openai-completions" &&
    Boolean(compat) &&
    "cacheControlFormat" in (compat as object) &&
    (compat as { cacheControlFormat?: unknown }).cacheControlFormat === "anthropic"
  );
}

/** The text of the run's pinned memory message, which is the view. */
export function pinnedViewText(context: Pick<Context, "messages">): string | undefined {
  const message = context.messages.find(
    (candidate) => (candidate as { rakazoPinned?: true }).rakazoPinned,
  );
  if (message?.role !== "user") return undefined;
  if (typeof message.content === "string") return message.content;
  const parts = message.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
  return parts.length === message.content.length ? parts.join("") : undefined;
}

/**
 * The view as consecutive blocks. Each holds four lines and the last whole block ends where the
 * mark goes; what is left of the view and its closing tag follows unmarked. Joined, the blocks
 * are the view again, byte for byte. Undefined when the view has no whole block.
 */
export function viewBlocks(view: string): { blocks: string[]; marked: number } | undefined {
  const pieces = view.match(/[^\n]*\n|[^\n]+$/g);
  if (!pieces || pieces[0] !== VIEW_HEAD || pieces.at(-1) !== VIEW_TAIL) return undefined;
  const lines = pieces.slice(1, -1);
  const whole = Math.floor(lines.length / VIEW_BLOCK_LINES);
  if (whole === 0) return undefined;
  const blocks: string[] = [];
  for (let block = 0; block < whole; block += 1) {
    const from = block * VIEW_BLOCK_LINES;
    blocks.push(
      (block === 0 ? VIEW_HEAD : "") + lines.slice(from, from + VIEW_BLOCK_LINES).join(""),
    );
  }
  blocks.push(lines.slice(whole * VIEW_BLOCK_LINES).join("") + VIEW_TAIL);
  return blocks.join("") === view ? { blocks, marked: whole - 1 } : undefined;
}

function markers(value: unknown, found: unknown[] = []): unknown[] {
  if (Array.isArray(value)) for (const item of value) markers(item, found);
  else if (isRecord(value)) {
    if (isRecord(value.cache_control)) found.push(value.cache_control);
    for (const item of Object.values(value)) markers(item, found);
  }
  return found;
}

type Part = Record<string, unknown>;

function withMarkedView(
  parts: Part[] | string,
  view: string,
  blocks: { blocks: string[]; marked: number },
  marker: unknown,
): Part[] | undefined {
  const list: Part[] = typeof parts === "string" ? [{ type: "text", text: parts }] : parts;
  const at = list.findIndex((part) => part.type === "text" && part.text === view);
  if (at < 0) return undefined;
  const original = list[at]!;
  const pieces = blocks.blocks.map(
    (text, index): Part => ({
      type: "text",
      text,
      ...(index === blocks.marked ? { cache_control: marker } : {}),
    }),
  );
  // A marker the request already put on the whole text stays on its last piece.
  if (original.cache_control !== undefined)
    pieces[pieces.length - 1] = { ...pieces.at(-1)!, cache_control: original.cache_control };
  return [...list.slice(0, at), ...pieces, ...list.slice(at + 1)];
}

/** The request with a marker on the view's last whole block, or undefined when none belongs there. */
export function markView(payload: unknown, view: string): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.messages)) return undefined;
  const existing = markers(payload);
  // Without a marker the request asked for none (retention off); at the limit there is no room.
  if (existing.length === 0 || existing.length >= MAX_CACHE_MARKERS) return undefined;
  const blocks = viewBlocks(view);
  if (!blocks) return undefined;
  for (const [index, message] of payload.messages.entries()) {
    if (!isRecord(message) || message.role !== "user") continue;
    const content = message.content;
    if (typeof content !== "string" && !Array.isArray(content)) continue;
    const parts = withMarkedView(content as Part[] | string, view, blocks, existing[0]);
    if (!parts) continue;
    const messages = [...payload.messages];
    messages[index] = { ...message, content: parts };
    return { ...payload, messages };
  }
  return undefined;
}

/**
 * Puts a cache marker inside the view, on its last whole block of four lines, so the next request
 * (which keeps those lines and adds after them) reads them from the cache even when the marker at
 * the end of the request moved on. After any hook already set, and never past the marker limit.
 */
export function withViewCacheMarks<O extends SimpleStreamOptions>(
  model: Pick<Model<Api>, "api" | "compat">,
  view: string | undefined,
  options: O,
): O {
  if (!view || !usesCacheMarkers(model)) return options;
  const previous = options.onPayload;
  return {
    ...options,
    async onPayload(payload, requestModel) {
      const replaced = await previous?.(payload, requestModel);
      return markView(replaced ?? payload, view) ?? replaced;
    },
  };
}
