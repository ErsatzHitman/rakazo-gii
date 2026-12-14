import type { LiveEvent } from "@rakazo/adapter-kit";
import { truncateUtf8 } from "@rakazo/core";

type TranscriptEvent = Extract<LiveEvent, { type: "transcript" }>;
type Role = TranscriptEvent["role"];

/** One item's cumulative text stops growing here. */
export const MAX_TRANSCRIPT_ITEM_BYTES = 32 * 1024;
const MAX_REMEMBERED_ITEMS = 64;
/** Two fragments of one speaker further apart than this on the provider timeline are two turns. */
const TURN_GAP_MS = 1200;

interface Item {
  role: Role;
  text: string;
  final: boolean;
  truncated: boolean;
}

/** The cumulative text of each transcript item of one session. */
export class TranscriptBook {
  private readonly items = new Map<string, Item>();
  private lastFinalUser: string | undefined;

  /** Adds a delta to the item's text. The event carries the whole text so far. */
  append(role: Role, itemId: string, delta: string): TranscriptEvent {
    const item = this.item(role, itemId);
    if (!item.final && !item.truncated) {
      const text = item.text + delta;
      item.text = truncateUtf8(text, MAX_TRANSCRIPT_ITEM_BYTES);
      item.truncated = item.text.length < text.length;
    }
    return { type: "transcript", role, itemId, text: item.text, final: item.final };
  }

  /** Ends the item. `text` replaces what the deltas built when the provider sends the full text. */
  finish(role: Role, itemId: string, text?: string): TranscriptEvent {
    const item = this.item(role, itemId);
    if (text !== undefined) item.text = truncateUtf8(text, MAX_TRANSCRIPT_ITEM_BYTES);
    item.final = true;
    if (role === "user") this.lastFinalUser = itemId;
    return { type: "transcript", role, itemId, text: item.text, final: true };
  }

  has(itemId: string): boolean {
    return this.items.has(itemId);
  }

  isFinal(itemId: string): boolean {
    return this.items.get(itemId)?.final ?? false;
  }

  /** The latest user item that is final, or undefined when the user has not finished a turn. */
  lastUserItemId(): string | undefined {
    return this.lastFinalUser;
  }

  private item(role: Role, itemId: string): Item {
    const existing = this.items.get(itemId);
    if (existing) return existing;
    const item: Item = { role, text: "", final: false, truncated: false };
    this.items.set(itemId, item);
    if (this.items.size > MAX_REMEMBERED_ITEMS) {
      for (const id of this.items.keys()) {
        if (id === this.lastFinalUser) continue;
        this.items.delete(id);
        break;
      }
    }
    return item;
  }
}

export interface TranscriptFragment {
  role: Role;
  delta: string;
  /** Position on the provider's session timeline. */
  startMs?: number;
  endMs?: number;
}

/**
 * Turns the delta-only transcript of a provider without item ids into items: a new item starts on
 * a change of speaker or after a gap of more than 1.2 s, and the previous item is then final.
 */
export class TurnSegmenter {
  private current: { role: Role; itemId: string; endMs: number | undefined } | undefined;
  private count = 0;

  constructor(private readonly book: TranscriptBook) {}

  /** Events for one fragment: the previous item's final when a new turn begins, then the delta. */
  push(fragment: TranscriptFragment): TranscriptEvent[] {
    const events: TranscriptEvent[] = [];
    const current = this.current;
    const startsNewTurn =
      !current ||
      current.role !== fragment.role ||
      (current.endMs !== undefined &&
        fragment.startMs !== undefined &&
        fragment.startMs - current.endMs > TURN_GAP_MS);
    if (current && startsNewTurn) events.push(this.book.finish(current.role, current.itemId));
    if (startsNewTurn) {
      this.count += 1;
      this.current = {
        role: fragment.role,
        itemId: `${fragment.role}-${this.count}`,
        endMs: undefined,
      };
    }
    const turn = this.current;
    if (!turn) return events;
    turn.endMs = fragment.endMs ?? turn.endMs;
    events.push(this.book.append(turn.role, turn.itemId, fragment.delta));
    return events;
  }

  /** The id of the item still open for this speaker, if any. */
  openItem(role: Role): string | undefined {
    return this.current?.role === role ? this.current.itemId : undefined;
  }

  /** Ends the open item of this speaker (or of anyone with no role) and returns its final event. */
  finishOpen(role?: Role): TranscriptEvent | undefined {
    const current = this.current;
    if (!current || (role !== undefined && current.role !== role)) return undefined;
    this.current = undefined;
    return this.book.finish(current.role, current.itemId);
  }
}
