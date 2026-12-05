import { createHmac } from "node:crypto";
import type { NoteEntry } from "../tools/builtin-office.tool-definition.js";

/** The Chief's notes on who people are, what its recurring meetings are for, and who owes what. */
export type NoteKind = "person" | "meeting" | "commitment";

export const NOTE_KINDS: readonly NoteKind[] = ["person", "meeting", "commitment"];

export const NOTE_DIRECTORY: Record<NoteKind, string> = {
  person: "people/",
  meeting: "meetings/",
  commitment: "commitments/",
};

/** The most documents of each kind a Chief keeps; at the cap the stalest retirable one goes. */
export const NOTE_CAPS: Record<NoteKind, number> = { person: 400, meeting: 100, commitment: 300 };

/** A value and whether the owner's own words set it. Anything else was seen in a connected app. */
export type Scalar = { value: string; owner?: true };

export interface Note {
  kind: NoteKind;
  /** The last date this note changed (YYYY-MM-DD). */
  updated: string;
  fields: Record<string, Scalar>;
  lists: Record<string, Scalar[]>;
}

interface Shape {
  fields: readonly string[];
  /** List name and the most entries it keeps. */
  lists: Readonly<Record<string, number>>;
  dates: readonly string[];
  /** What a note is found by: only the owner's own words change these on an existing note. */
  identityFields: readonly string[];
  identityLists: readonly string[];
}

const SHAPES: Record<NoteKind, Shape> = {
  person: {
    fields: ["name", "role", "org", "lastContact", "lastContactAbout"],
    lists: { emails: 5, facts: 20 },
    dates: ["lastContact"],
    identityFields: ["name"],
    identityLists: ["emails"],
  },
  meeting: {
    fields: ["title", "purpose", "cadence", "lastNoted"],
    lists: { attendees: 20, decisions: 10 },
    dates: ["lastNoted"],
    identityFields: ["title"],
    identityLists: [],
  },
  commitment: {
    fields: ["owes", "to", "what", "due", "status", "closedAt", "meeting", "thread", "replied"],
    lists: {},
    dates: ["due", "closedAt", "replied"],
    identityFields: ["owes", "to"],
    identityLists: [],
  },
};

export const FIELD_MAX = 160;
export const LIST_ITEM_MAX = 200;
const OWNER_MARK = " [owner]";

const STOPWORDS = new Set(["the", "a", "an", "to", "of", "for", "and", "by", "on", "in", "with"]);

/** The key every note id is derived from; absent configuration means no notes. */
export function officeNotesKey(encryptionKey: string): string {
  return createHmac("sha256", encryptionKey).update("rakazo:office-notes:v1").digest("hex");
}

export function normalizedText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function tokens(text: string): string[] {
  return normalizedText(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** One plain line: no control characters, markup, brackets or the separators the format uses. */
export function plainLine(text: string, max = FIELD_MAX): string {
  const cleaned = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/[<>`[\]|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= max) return cleaned;
  const cut = cleaned.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trim();
}

export function isDate(text: string | undefined): text is string {
  return (
    text !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text))
  );
}

function isEmail(text: string): boolean {
  return text.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

export function noteId(notesKey: string, botId: string, kind: NoteKind, key: string): string {
  return createHmac("sha256", notesKey)
    .update(`${botId}:${kind}:${normalizedText(key)}`)
    .digest("hex")
    .slice(0, 32);
}

export const notePath = (kind: NoteKind, id: string) => `${NOTE_DIRECTORY[kind]}${id}.md`;
export const noteRef = (kind: NoteKind, id: string) => `${kind}:${id}`;

export function parseRef(ref: string): { kind: NoteKind; id: string } | undefined {
  const match = /^(person|meeting|commitment):([0-9a-f]{32})$/.exec(ref.trim());
  return match ? { kind: match[1] as NoteKind, id: match[2]! } : undefined;
}

/** The id a note found by its own content has: first email, else name; title; the parties and task. */
export function entryKey(entry: CleanEntry): string | undefined {
  const { fields, lists } = entry;
  if (entry.kind === "person") return lists.emails?.[0] ?? fields.name;
  if (entry.kind === "meeting") return fields.title;
  if (!fields.owes || !fields.what) return undefined;
  return `${fields.owes}|${fields.to ?? ""}|${fields.what}`;
}

/** What a call gives, cleaned to the plain fields a note holds. */
export interface CleanEntry {
  kind: NoteKind;
  ref?: string;
  fields: Record<string, string>;
  lists: Record<string, string[]>;
}

/** Cleans a tool entry; a value that is not usable (a bad date or email) is left out. */
export function cleanEntry(entry: NoteEntry, today: string): CleanEntry {
  const shape = SHAPES[entry.kind];
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  const raw = entry as Record<string, unknown>;
  for (const key of shape.fields) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    // A thread id is matched exactly, so one that does not fit is dropped, never cut short.
    const text = plainLine(value, key === "thread" ? FIELD_MAX + 1 : FIELD_MAX);
    if (!text || (shape.dates.includes(key) && !isDate(text))) continue;
    if (key === "thread" && text.length > FIELD_MAX) continue;
    fields[key] = text;
  }
  for (const key of Object.keys(shape.lists)) {
    const value = raw[key];
    if (!Array.isArray(value)) continue;
    const items = value.flatMap((item) => {
      if (typeof item !== "string") return [];
      const text = plainLine(
        item,
        key === "facts" || key === "decisions" ? LIST_ITEM_MAX : FIELD_MAX,
      );
      if (key === "emails") return isEmail(text.toLowerCase()) ? [text.toLowerCase()] : [];
      if (!text) return [];
      return [key === "decisions" ? `${today}: ${text}` : text];
    });
    if (items.length) lists[key] = items;
  }
  if (entry.kind === "person" && !fields.name && lists.emails?.[0]) fields.name = lists.emails[0];
  if (entry.kind === "commitment") {
    if (fields.owes) fields.owes = normalizedText(fields.owes) === "owner" ? "owner" : fields.owes;
    if (fields.owes && fields.owes !== "owner" && !fields.to) fields.to = "owner";
  }
  return { kind: entry.kind, ...(entry.ref ? { ref: entry.ref } : {}), fields, lists };
}

export function emptyNote(kind: NoteKind, today: string): Note {
  return { kind, updated: today, fields: {}, lists: {} };
}

const mark = (scalar: Scalar) => `${scalar.value}${scalar.owner ? OWNER_MARK : ""}`;

export function renderNote(note: Note): string {
  const shape = SHAPES[note.kind];
  const lines = [`Kind: ${note.kind}`, `Updated: ${note.updated}`];
  for (const key of shape.fields) {
    const scalar = note.fields[key];
    if (scalar) lines.push(`${key}: ${mark(scalar)}`);
  }
  for (const key of Object.keys(shape.lists)) {
    for (const item of note.lists[key] ?? []) lines.push(`- ${key}: ${mark(item)}`);
  }
  return `${lines.join("\n")}\n`;
}

function parseScalar(text: string): Scalar | undefined {
  const owner = text.endsWith(OWNER_MARK);
  const value = owner ? text.slice(0, -OWNER_MARK.length) : text;
  if (!value || value !== plainLine(value, LIST_ITEM_MAX)) return undefined;
  return owner ? { value, owner: true } : { value };
}

/** A malformed or foreign document is undefined, so callers skip it and never rewrite it. */
export function parseNote(content: string, expected: NoteKind): Note | undefined {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines[0] !== `Kind: ${expected}`) return undefined;
  const updated = /^Updated: (.+)$/.exec(lines[1] ?? "")?.[1];
  if (!isDate(updated)) return undefined;
  const shape = SHAPES[expected];
  const note = emptyNote(expected, updated);
  for (const line of lines.slice(2)) {
    const listed = line.startsWith("- ");
    const separator = line.indexOf(": ");
    if (separator < 1) return undefined;
    const key = line.slice(listed ? 2 : 0, separator);
    const scalar = parseScalar(line.slice(separator + 2));
    if (!scalar) return undefined;
    if (listed) {
      const cap = shape.lists[key];
      if (cap === undefined) return undefined;
      const items = note.lists[key] ?? [];
      if (items.length >= cap) return undefined;
      note.lists[key] = [...items, scalar];
    } else {
      if (!shape.fields.includes(key) || note.fields[key]) return undefined;
      if (shape.dates.includes(key) && !isDate(scalar.value)) return undefined;
      note.fields[key] = scalar;
    }
  }
  return note;
}

/** Who writes and what they may pin: only the owner's own words set a value the owner told. */
export interface Writer {
  today: string;
  /** Whether the owner's own words contain this value. Never true outside the owner's own chat. */
  pins: (value: string) => boolean;
  /** The owner's own chat closed the commitment this entry names, which pins the close. */
  ownerClose?: boolean;
  /** The owner's own chat named a closed commitment and said it is open again. */
  ownerReopen?: boolean;
  /** The owner's own chat named this commitment and said it is open, which clears a seen reply. */
  ownerOpen?: boolean;
}

function cappedList(items: Scalar[], cap: number): Scalar[] {
  const kept = [...items];
  while (kept.length > cap) {
    const drop = kept.findIndex((item) => !item.owner);
    kept.splice(Math.max(drop, 0), 1);
  }
  return kept;
}

/** Merges an entry into a note under the pin and seen rules, and says whether anything changed. */
export function mergeEntry(
  existing: Note | undefined,
  entry: CleanEntry,
  writer: Writer,
): { note: Note; changed: boolean } {
  const shape = SHAPES[entry.kind];
  const note: Note = existing ? structuredClone(existing) : emptyNote(entry.kind, writer.today);
  for (const [key, value] of Object.entries(entry.fields)) {
    const current = note.fields[key];
    const pinned = writer.pins(value) || (key === "status" && Boolean(writer.ownerReopen));
    // A close is applied below, and only the owner's own words reopen a closed commitment.
    if (key === "status" && value !== "open") continue;
    if (current?.value === value) {
      if (pinned && !current.owner) current.owner = true;
      continue;
    }
    if (key === "status" && isClosed(note) && !pinned) continue;
    // A mail cannot rename a person or move a commitment to someone else.
    if (existing && shape.identityFields.includes(key) && !pinned) continue;
    if (current?.owner && !pinned) continue;
    // The mail a commitment came from is set once, so later mail cannot repoint it.
    if (key === "thread" && current && !pinned) continue;
    note.fields[key] = pinned ? { value, owner: true } : { value };
  }
  const closeTo = entry.fields.status && entry.fields.status !== "open";
  if (closeTo && writer.ownerClose) {
    note.fields.status = { value: entry.fields.status!, owner: true };
    note.fields.closedAt = { value: writer.today, owner: true };
  } else if (closeTo && !note.fields.status?.owner) {
    // What mail or a calendar showed closes it as seen: shown that way, never overdue, retired
    // like any closed commitment, and the owner can still reopen it in chat.
    note.fields.status = { value: entry.fields.status! };
    note.fields.closedAt = { value: writer.today };
  }
  if (entry.kind === "commitment") {
    note.fields.status ??= { value: "open" };
    if (note.fields.status.value === "open") delete note.fields.closedAt;
    if (writer.ownerOpen) delete note.fields.replied;
  }
  for (const [key, items] of Object.entries(entry.lists)) {
    const list = note.lists[key] ?? [];
    note.lists[key] = list;
    for (const value of items) {
      const pinned = writer.pins(value);
      const found = list.find((item) => normalizedText(item.value) === normalizedText(value));
      if (found) {
        if (pinned && !found.owner) found.owner = true;
        continue;
      }
      if (existing && shape.identityLists.includes(key) && !pinned) continue;
      list.push(pinned ? { value, owner: true } : { value });
    }
    note.lists[key] = cappedList(list, shape.lists[key] ?? 20);
  }
  for (const key of Object.keys(note.lists)) if (!note.lists[key]?.length) delete note.lists[key];
  const changed =
    !existing || renderNote(existing) !== renderNote({ ...note, updated: existing.updated });
  if (changed) note.updated = writer.today;
  return { note, changed };
}

export const isClosed = (note: Note) =>
  note.fields.status?.value === "done" || note.fields.status?.value === "dropped";

export function isOwnerPinned(note: Note): boolean {
  return (
    Object.values(note.fields).some((scalar) => scalar.owner) ||
    Object.values(note.lists).some((items) => items.some((item) => item.owner))
  );
}

/** The name or title a note is shown and matched by. */
export function noteLabel(note: Note): string {
  const { fields } = note;
  if (note.kind === "person") return fields.name?.value ?? "";
  if (note.kind === "meeting") return fields.title?.value ?? "";
  return `${fields.owes?.value ?? ""}: ${fields.what?.value ?? ""}`;
}

function contentTokens(text: string): Set<string> {
  return new Set(tokens(text).filter((token) => !STOPWORDS.has(token)));
}

/** The same promise worded again: same parties, compatible dates, mostly the same words. */
export function sameCommitment(existing: Note, entry: { fields: Record<string, string> }): boolean {
  const { fields } = entry;
  const a = existing.fields;
  const party = (left: string | undefined, right: string | undefined) =>
    normalizedText(left ?? "") === normalizedText(right ?? "");
  if (!party(a.owes?.value, fields.owes) || !party(a.to?.value, fields.to)) return false;
  const due = a.due?.value;
  if (due && fields.due && due !== fields.due) return false;
  const left = contentTokens(a.what?.value ?? "");
  const right = contentTokens(fields.what ?? "");
  if (!left.size || !right.size) return false;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.max(left.size, right.size) >= 0.8;
}

/** One plain sentence per note, for what the memory provider learns from a scheduled run. */
export function noteSummaryLine(note: Note): string {
  const v = (key: string) => note.fields[key]?.value;
  const list = (key: string) => (note.lists[key] ?? []).map((item) => item.value);
  const join = (parts: Array<string | undefined>) => parts.filter(Boolean).join("; ");
  if (note.kind === "person") {
    const role = [v("role"), v("org") ? `at ${v("org")}` : undefined].filter(Boolean).join(" ");
    const contact = v("lastContact")
      ? `last contact ${v("lastContact")}${v("lastContactAbout") ? ` about ${v("lastContactAbout")}` : ""}`
      : undefined;
    return `${v("name")}: ${join([role, contact, ...list("facts")])}`;
  }
  if (note.kind === "meeting") {
    return `Meeting "${v("title")}": ${join([v("purpose"), v("cadence"), ...list("decisions")])}`;
  }
  const parties = v("to") ? `${v("owes")} owes ${v("to")}` : `${v("owes")} owes`;
  return `Commitment: ${parties} ${v("what")}${v("due") ? ` by ${v("due")}` : ""} (${v("status") ?? "open"})`;
}

const DAY_MS = 86_400_000;

export function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(date) - days * DAY_MS).toISOString().slice(0, 10);
}

/** A closed commitment is kept this long, an idle person this long, a quiet meeting these. */
export const CLOSED_COMMITMENT_DAYS = 30;
const IDLE_PERSON_DAYS = 540;
const QUIET_MEETING_DAYS = 180;
const MEETING_WITH_DECISIONS_DAYS = 540;
export const LONG_OVERDUE_DAYS = 90;

/** Whether an entry may be removed to make room: closed, or unpinned and owed nothing. */
export function isEvictable(note: Note, hasOpenCommitment: boolean): boolean {
  if (note.kind === "commitment") return isClosed(note);
  return !isOwnerPinned(note) && !hasOpenCommitment;
}

function lastActivity(note: Note): string {
  const dates = [note.updated, note.fields.lastContact?.value, note.fields.lastNoted?.value];
  return dates.filter(isDate).sort().at(-1) ?? note.updated;
}

/** Whether a note has gone stale enough to be tidied away. Open commitments never are. */
export function isRetirable(note: Note, today: string, hasOpenCommitment: boolean): boolean {
  if (note.kind === "commitment") {
    const closed = note.fields.closedAt?.value ?? note.updated;
    return isClosed(note) && closed <= daysBefore(today, CLOSED_COMMITMENT_DAYS);
  }
  if (!isEvictable(note, hasOpenCommitment)) return false;
  const idleDays =
    note.kind === "person"
      ? IDLE_PERSON_DAYS
      : note.lists.decisions?.length
        ? MEETING_WITH_DECISIONS_DAYS
        : QUIET_MEETING_DAYS;
  return lastActivity(note) <= daysBefore(today, idleDays);
}

/** The date a note first becomes retirable, so a Chief that stops writing is still tidied. */
export function retirableOn(note: Note): string | undefined {
  if (note.kind === "commitment") {
    if (!isClosed(note)) return undefined;
    return daysBefore(note.fields.closedAt?.value ?? note.updated, -CLOSED_COMMITMENT_DAYS);
  }
  if (isOwnerPinned(note)) return undefined;
  const idleDays =
    note.kind === "person"
      ? IDLE_PERSON_DAYS
      : note.lists.decisions?.length
        ? MEETING_WITH_DECISIONS_DAYS
        : QUIET_MEETING_DAYS;
  return daysBefore(lastActivity(note), -idleDays);
}

/** Whether a commitment is about this meeting, by its title. */
export function involvesMeeting(commitment: Note, meeting: Note): boolean {
  const title = normalizedText(meeting.fields.title?.value ?? "");
  return normalizedText(commitment.fields.meeting?.value ?? "") === title;
}

/** Whether an open commitment names this person or this meeting. */
export function hasOpenCommitment(note: Note, commitments: readonly Note[]): boolean {
  return commitments.some(
    (commitment) =>
      !isClosed(commitment) &&
      (note.kind === "person"
        ? involvesPerson(commitment, note)
        : note.kind === "meeting" && involvesMeeting(commitment, note)),
  );
}

/** Whether a commitment names this person: one of its parties is the person or their first name. */
export function involvesPerson(commitment: Note, person: Note): boolean {
  const name = new Set(tokens(person.fields.name?.value ?? ""));
  if (!name.size) return false;
  return [commitment.fields.owes?.value, commitment.fields.to?.value].some((party) => {
    if (!party || party === "owner") return false;
    const words = tokens(party);
    return words.length > 0 && words.every((word) => name.has(word));
  });
}
