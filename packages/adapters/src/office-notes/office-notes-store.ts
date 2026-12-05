import type { AdapterContext, MemoryStore } from "@rakazo/adapter-kit";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import { OFFICE_NOTES_SCOPE } from "@rakazo/contracts";
import { retry } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { NoteEntry } from "../tools/builtin-office.tool-definition.js";
import type { CleanEntry, Note, NoteKind } from "./office-notes.js";
import {
  cleanEntry,
  daysBefore,
  entryKey,
  hasOpenCommitment,
  involvesMeeting,
  involvesPerson,
  isClosed,
  isEvictable,
  isOwnerPinned,
  LONG_OVERDUE_DAYS,
  mergeEntry,
  NOTE_CAPS,
  NOTE_DIRECTORY,
  normalizedText,
  noteId,
  notePath,
  noteRef,
  parseNote,
  parseRef,
  plainLine,
  renderNote,
  sameCommitment,
  tokens,
} from "./office-notes.js";
import {
  OFFICE_NOTES_NEEDS_IDENTITY,
  OFFICE_NOTES_NOT_NAMED,
  OFFICE_NOTES_NOT_OWNER_RUN,
  OFFICE_NOTES_NOTHING_TO_CLOSE,
  OFFICE_NOTES_UNREADABLE,
  officeNotesCandidates,
  officeNotesCapFull,
  officeNotesUnknownRef,
} from "./office-notes.prompt.js";
import type { NotesAuthority } from "./office-notes-authority.js";
import { ownerNamed, writerFor } from "./office-notes-authority.js";

export interface NotesEnv {
  memory: MemoryStore;
  prisma: PrismaClient;
  context: AdapterContext;
  botId: string;
  notesKey: string;
  sourceRunId?: string;
  sourceThreadId?: string;
}

export interface StoredNote {
  id: string;
  /** The document row, which the tidy prunes revisions of. */
  documentId: string;
  kind: NoteKind;
  revision: number;
  updatedAt: string | undefined;
  note: Note;
}

const COMMIT_TRIES = 3;
const MAX_MATCHES_PER_QUERY = 5;
const RESULT_BUDGET_CHARS = 7_000;
const LONG_OVERDUE_LISTED = 5;
export const MAX_QUERIES_PER_LOOKUP = 8;
export const MAX_ENTRIES_PER_RECORD = 12;

const idOf = (path: string, kind: NoteKind) =>
  path.slice(NOTE_DIRECTORY[kind].length).replace(/\.md$/, "");

function toStored(
  kind: NoteKind,
  doc: { id: string; path: string; content: string; revision: number; updatedAt?: string },
): StoredNote | undefined {
  const note = parseNote(doc.content, kind);
  return note
    ? {
        id: idOf(doc.path, kind),
        documentId: doc.id,
        kind,
        revision: doc.revision,
        updatedAt: doc.updatedAt,
        note,
      }
    : undefined;
}

/** What one call read: a kind is scanned at most once, however many entries it holds. */
export class NotesReader {
  private readonly scans = new Map<NoteKind, Promise<StoredNote[]>>();
  /** Kinds whose scan returned as many documents as the kind may hold. */
  readonly atCap = new Set<NoteKind>();

  constructor(readonly env: NotesEnv) {}

  /** One document: "unreadable" when it exists but is not in the format, so it is left alone. */
  async readDocument(kind: NoteKind, id: string): Promise<StoredNote | "unreadable" | undefined> {
    const { documents } = await this.env.memory.read(
      { scope: OFFICE_NOTES_SCOPE, botId: this.env.botId, path: notePath(kind, id) },
      this.env.context,
    );
    const [doc] = documents;
    return doc ? (toStored(kind, doc) ?? "unreadable") : undefined;
  }

  async read(kind: NoteKind, id: string): Promise<StoredNote | undefined> {
    const stored = await this.readDocument(kind, id);
    return stored === "unreadable" ? undefined : stored;
  }

  scan(kind: NoteKind): Promise<StoredNote[]> {
    let scan = this.scans.get(kind);
    if (!scan) {
      scan = this.env.memory
        .read(
          {
            scope: OFFICE_NOTES_SCOPE,
            botId: this.env.botId,
            pathPrefix: NOTE_DIRECTORY[kind],
            limit: NOTE_CAPS[kind],
          },
          this.env.context,
        )
        .then(({ documents }) => {
          if (documents.length >= NOTE_CAPS[kind]) this.atCap.add(kind);
          return documents.flatMap((doc) => toStored(kind, doc) ?? []);
        });
      this.scans.set(kind, scan);
    }
    return scan;
  }

  /** Keeps a scan this call already read in step with what it wrote. */
  async wrote(stored: StoredNote) {
    const scan = this.scans.get(stored.kind);
    if (!scan) return;
    const list = await scan;
    const at = list.findIndex((item) => item.id === stored.id);
    if (at < 0) list.push(stored);
    else list[at] = stored;
    if (list.length >= NOTE_CAPS[stored.kind]) this.atCap.add(stored.kind);
  }

  /** Forget what a scan held, after documents were removed. */
  changed(kind: NoteKind) {
    this.scans.delete(kind);
    this.atCap.delete(kind);
  }
}

const dateOrder = (a: string | undefined, b: string | undefined) =>
  (a ?? "9999-99-99").localeCompare(b ?? "9999-99-99");

function seen(scalar: { value: string; owner?: true } | undefined): string | undefined {
  if (!scalar) return undefined;
  return scalar.owner ? scalar.value : `${scalar.value} (seen)`;
}

const seenList = (items: Note["lists"][string] | undefined) =>
  (items ?? []).map((item) => seen(item) as string);

function commitmentView(stored: StoredNote, today: string) {
  const { fields } = stored.note;
  const due = fields.due?.value;
  const overdue = Boolean(due && due < today && !isClosed(stored.note));
  return {
    ref: noteRef("commitment", stored.id),
    owes: seen(fields.owes),
    ...(fields.to ? { to: seen(fields.to) } : {}),
    what: seen(fields.what),
    ...(due ? { due } : {}),
    status: isClosed(stored.note) ? seen(fields.status) : "open",
    ...(fields.meeting ? { meeting: seen(fields.meeting) } : {}),
    ...(fields.replied ? { replied: seen(fields.replied) } : {}),
    ...(overdue ? { overdue: true } : {}),
    ...(overdue && due! < daysBefore(today, LONG_OVERDUE_DAYS) ? { longOverdue: true } : {}),
  };
}

type CommitmentView = ReturnType<typeof commitmentView>;

/** Overdue first, then by due date; very old overdue ones last and only a few. */
function orderCommitments(views: CommitmentView[]): CommitmentView[] {
  const fresh = views.filter((view) => !view.longOverdue);
  const stale = views.filter((view) => view.longOverdue).slice(0, LONG_OVERDUE_LISTED);
  const rank = (view: CommitmentView) => (view.overdue ? 0 : 1);
  fresh.sort((a, b) => rank(a) - rank(b) || dateOrder(a.due, b.due));
  stale.sort((a, b) => dateOrder(a.due, b.due));
  return [...fresh, ...stale];
}

function personView(stored: StoredNote, open: CommitmentView[]) {
  const { fields, lists } = stored.note;
  return {
    ref: noteRef("person", stored.id),
    kind: "person" as const,
    name: seen(fields.name),
    ...(fields.role ? { role: seen(fields.role) } : {}),
    ...(fields.org ? { org: seen(fields.org) } : {}),
    ...(lists.emails ? { emails: (lists.emails ?? []).map((item) => item.value) } : {}),
    ...(fields.lastContact
      ? {
          lastContact: fields.lastContact.value,
          ...(fields.lastContactAbout ? { about: seen(fields.lastContactAbout) } : {}),
        }
      : {}),
    ...(lists.facts ? { facts: seenList(lists.facts) } : {}),
    ...(open.length ? { open } : {}),
  };
}

function meetingView(stored: StoredNote, open: CommitmentView[]) {
  const { fields, lists } = stored.note;
  return {
    ref: noteRef("meeting", stored.id),
    kind: "meeting" as const,
    title: seen(fields.title),
    ...(fields.purpose ? { purpose: seen(fields.purpose) } : {}),
    ...(fields.cadence ? { cadence: seen(fields.cadence) } : {}),
    ...(fields.lastNoted ? { lastNoted: fields.lastNoted.value } : {}),
    ...(lists.attendees ? { attendees: seenList(lists.attendees) } : {}),
    ...(lists.decisions ? { decisions: seenList(lists.decisions) } : {}),
    ...(open.length ? { open } : {}),
  };
}

function titleMatches(query: string, title: string | undefined): boolean {
  const wanted = tokens(query);
  const have = new Set(tokens(title ?? ""));
  return wanted.length > 0 && wanted.every((token) => have.has(token));
}

/** People and meetings a query names: the direct read first, then every note whose name holds it. */
async function findMatches(
  reader: NotesReader,
  query: string,
): Promise<{ kind: "person" | "meeting"; stored: StoredNote }[]> {
  const { env } = reader;
  const text = query.trim();
  const found = new Map<string, { kind: "person" | "meeting"; stored: StoredNote }>();
  const add = (kind: "person" | "meeting", stored: StoredNote | undefined) => {
    if (stored) found.set(noteRef(kind, stored.id), { kind, stored });
  };
  const key = normalizedText(text);
  add("person", await reader.read("person", noteId(env.notesKey, env.botId, "person", key)));
  add("meeting", await reader.read("meeting", noteId(env.notesKey, env.botId, "meeting", key)));
  for (const stored of await reader.scan("person")) {
    const emails = (stored.note.lists.emails ?? []).map((item) => item.value);
    if (emails.includes(key) || titleMatches(text, stored.note.fields.name?.value))
      add("person", stored);
  }
  for (const stored of await reader.scan("meeting"))
    if (titleMatches(text, stored.note.fields.title?.value)) add("meeting", stored);
  return [...found.values()].slice(0, MAX_MATCHES_PER_QUERY);
}

export interface LookupInput {
  action: "find" | "commitments";
  queries?: string[];
  with?: string;
  dueBefore?: string;
  threads?: string[];
  status?: "open" | "done" | "dropped";
}

/** What `look_up_notes` returns. Never longer than the result budget. */
export async function lookupOfficeNotes(
  reader: NotesReader,
  input: LookupInput,
  today: string,
): Promise<Record<string, unknown>> {
  if (input.action === "commitments") {
    const status = input.status ?? "open";
    const person = input.with?.trim();
    // Cleaned the way a stored thread id is, so an id with markup still finds its commitment.
    const threads = (input.threads ?? []).map((thread) => plainLine(thread)).filter(Boolean);
    const all = await reader.scan("commitment");
    const views = all
      .filter(({ note }) => (note.fields.status?.value ?? "open") === status)
      .filter(
        ({ note }) =>
          !input.dueBefore || (note.fields.due && note.fields.due.value <= input.dueBefore),
      )
      .filter(
        ({ note }) =>
          !threads.length ||
          (note.fields.thread !== undefined && threads.includes(note.fields.thread.value)),
      )
      .filter(
        ({ note }) =>
          !person ||
          [note.fields.owes?.value, note.fields.to?.value].some((party) =>
            party && party !== "owner"
              ? titleMatches(person, party) || titleMatches(party, person)
              : false,
          ),
      )
      .map((stored) => commitmentView(stored, today));
    const ordered = orderCommitments(views);
    return withinBudget((trim, count) => ({
      commitments: ordered.slice(0, count * 40).map((view) => trim(view)),
    }));
  }
  const openByRef = async (matches: (c: StoredNote) => boolean) =>
    orderCommitments(
      (await reader.scan("commitment"))
        .filter((stored) => !isClosed(stored.note) && matches(stored))
        .map((stored) => commitmentView(stored, today)),
    );
  const results: Array<{ query: string; matches: Record<string, unknown>[] }> = [];
  for (const query of (input.queries ?? []).slice(0, MAX_QUERIES_PER_LOOKUP)) {
    const matches: Record<string, unknown>[] = [];
    for (const { kind, stored } of await findMatches(reader, query)) {
      if (kind === "person") {
        const open = await openByRef((c) => involvesPerson(c.note, stored.note));
        matches.push(personView(stored, open));
      } else {
        const open = await openByRef((c) => involvesMeeting(c.note, stored.note));
        matches.push(meetingView(stored, open));
      }
    }
    results.push({ query, matches });
  }
  return withinBudget((trim, count) => ({
    results: results.map((entry) => ({
      query: entry.query,
      matches: entry.matches.slice(0, count).map((view) => trim(view)),
    })),
  }));
}

const BUDGETS = [
  { list: 10, count: 5 },
  { list: 3, count: 3 },
  { list: 1, count: 1 },
];

/** A view with its long lists cut to a few entries. */
function trimmed<T extends object>(view: T, list: number): T {
  return Object.fromEntries(
    Object.entries(view).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.slice(0, list) : value,
    ]),
  ) as T;
}

/** The first of ever shorter results that fits the budget. */
function withinBudget<T extends object>(
  build: (trim: (view: T) => T, count: number) => Record<string, unknown>,
): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  for (const { list, count } of BUDGETS) {
    result = build((view) => trimmed(view, list), count);
    if (JSON.stringify(result).length <= RESULT_BUDGET_CHARS) break;
  }
  return result;
}

export interface RecordedEntry {
  ref?: string;
  status: "created" | "updated" | "unchanged" | "refused";
  reason?: string;
  candidates?: string[];
}

interface Target {
  kind: NoteKind;
  id: string;
  existing: StoredNote | undefined;
}

type Resolved = Target | { refused: string; candidates?: string[] };

/**
 * A closed commitment worded the same but due on another date is the next time it recurs, which
 * opens a note of its own. Only the owner naming it and saying it is open again reopens the old one.
 */
function isNewOccurrence(closed: Note, entry: CleanEntry, authority: NotesAuthority): boolean {
  const { due, status } = entry.fields;
  if (!isClosed(closed) || !due || due === closed.fields.due?.value) return false;
  if (status === "done" || status === "dropped") return false;
  return !(status === "open" && authority.ownerRun && ownerNamed(authority.words, closed));
}

const names = (entry: CleanEntry) => entry.fields.name ?? entry.lists.emails?.[0] ?? "";

/** Finds the document an entry updates, or the id a new one gets. */
async function resolve(
  reader: NotesReader,
  entry: CleanEntry,
  authority: NotesAuthority,
): Promise<Resolved> {
  const { env } = reader;
  const { kind } = entry;
  const idFor = (key: string) => noteId(env.notesKey, env.botId, kind, key);
  if (entry.ref) {
    const ref = parseRef(entry.ref);
    if (!ref || ref.kind !== kind) return { refused: officeNotesUnknownRef(entry.ref) };
    const existing = await reader.readDocument(kind, ref.id);
    if (existing === "unreadable") return { refused: OFFICE_NOTES_UNREADABLE };
    return existing
      ? { kind, id: ref.id, existing }
      : { refused: officeNotesUnknownRef(entry.ref) };
  }
  const key = entryKey(entry);
  if (!key) return { refused: OFFICE_NOTES_NEEDS_IDENTITY };
  const keys = kind === "person" ? [...(entry.lists.emails ?? []), names(entry)] : [key];
  for (const candidate of keys) {
    const id = idFor(candidate);
    const existing = await reader.readDocument(kind, id);
    if (existing === "unreadable") return { refused: OFFICE_NOTES_UNREADABLE };
    if (!existing) continue;
    if (kind === "commitment" && isClosed(existing.note)) {
      const { due, status } = entry.fields;
      const closing = status === "done" || status === "dropped";
      const recurring = due !== undefined && due !== existing.note.fields.due?.value;
      if (recurring && (closing || isNewOccurrence(existing.note, entry, authority))) {
        const next = idFor(`${key}|${due}`);
        const later = await reader.readDocument(kind, next);
        if (later === "unreadable") return { refused: OFFICE_NOTES_UNREADABLE };
        if (later || !closing) return { kind, id: next, existing: later };
      }
      if (closing && (!due || recurring)) {
        const open = (await reader.scan("commitment")).find(
          (stored) => !isClosed(stored.note) && sameCommitment(stored.note, entry),
        );
        if (open) return { kind, id: open.id, existing: open };
      }
    }
    return { kind, id, existing };
  }
  if (kind === "person") {
    const emails = new Set(entry.lists.emails ?? []);
    const people = await reader.scan("person");
    const shared = people.find((stored) =>
      (stored.note.lists.emails ?? []).some((item) => emails.has(item.value)),
    );
    if (shared) return { kind, id: shared.id, existing: shared };
    const same = people.filter(
      (stored) =>
        normalizedText(stored.note.fields.name?.value ?? "") === normalizedText(names(entry)),
    );
    const compatible = same.filter(
      (stored) => !emails.size || !(stored.note.lists.emails ?? []).length,
    );
    if (compatible.length === 1) return { kind, id: compatible[0]!.id, existing: compatible[0] };
    if (compatible.length > 1 && !emails.size)
      return {
        refused: officeNotesCandidates(compatible.map((stored) => noteRef("person", stored.id))),
        candidates: compatible.map((stored) => noteRef("person", stored.id)),
      };
  }
  if (kind === "meeting") {
    const title = normalizedText(entry.fields.title ?? "");
    const same = (await reader.scan("meeting")).find(
      (stored) => normalizedText(stored.note.fields.title?.value ?? "") === title,
    );
    if (same) return { kind, id: same.id, existing: same };
  }
  if (kind === "commitment") {
    const same = (await reader.scan("commitment")).find(
      (stored) => !isClosed(stored.note) && sameCommitment(stored.note, entry),
    );
    if (same) return { kind, id: same.id, existing: same };
  }
  return { kind, id: idFor(key), existing: undefined };
}

const EVICTION_PAGE = 25;

/** Removes the stalest entry that may go, to make room at a kind's cap. */
async function evictOne(reader: NotesReader, kind: NoteKind): Promise<boolean> {
  const { env } = reader;
  const commitments =
    kind === "commitment" ? [] : (await reader.scan("commitment")).map((stored) => stored.note);
  // Pinned notes and those with an open commitment gather at the stale end, so keep paging.
  for (let skip = 0; ; skip += EVICTION_PAGE) {
    const page = await env.prisma.memoryDocument.findMany({
      where: {
        spaceId: env.context.spaceId,
        scope: OFFICE_NOTES_SCOPE,
        botId: env.botId,
        path: { startsWith: NOTE_DIRECTORY[kind] },
      },
      orderBy: { updatedAt: "asc" },
      skip,
      take: EVICTION_PAGE,
      select: { id: true, content: true },
    });
    for (const doc of page) {
      const note = parseNote(doc.content, kind);
      if (note && !isEvictable(note, hasOpenCommitment(note, commitments))) continue;
      await env.prisma.memoryDocument.deleteMany({ where: { id: doc.id } });
      reader.changed(kind);
      return true;
    }
    if (page.length < EVICTION_PAGE) return false;
  }
}

export interface RecordInput {
  entries?: NoteEntry[];
  forget?: string[];
}

/** What an entry did, as refs and counts only. */
export interface RecordOutcome {
  entries: RecordedEntry[];
  forgotten: number;
  /** An entry carried a value the owner's own words set. */
  pinned: boolean;
  /** Something was written, so the tidy is armed. */
  wrote: boolean;
}

type Attempt =
  | { outcome: "refused"; reason: string }
  | { outcome: "unchanged" }
  | { outcome: "written"; status: "created" | "updated"; stored: StoredNote; pinned: boolean };

export async function recordOfficeNotes(
  reader: NotesReader,
  input: RecordInput,
  authority: NotesAuthority,
  today: string,
): Promise<RecordOutcome> {
  const { env } = reader;
  const writer = writerFor(authority, today);
  const outcome: RecordOutcome = { entries: [], forgotten: 0, pinned: false, wrote: false };
  for (const raw of (input.entries ?? []).slice(0, MAX_ENTRIES_PER_RECORD)) {
    const entry = cleanEntry(raw, today);
    const closing = entry.fields.status === "done" || entry.fields.status === "dropped";
    const target = await resolve(reader, entry, authority);
    if ("refused" in target) {
      outcome.entries.push({
        status: "refused",
        reason: target.refused,
        ...(target.candidates ? { candidates: target.candidates } : {}),
      });
      continue;
    }
    const { kind, id } = target;
    if (closing) {
      const reason = !target.existing
        ? OFFICE_NOTES_NOTHING_TO_CLOSE
        : authority.ownerRun && !ownerNamed(authority.words, target.existing.note)
          ? OFFICE_NOTES_NOT_NAMED
          : undefined;
      if (reason) {
        outcome.entries.push({ ref: noteRef(kind, id), status: "refused", reason });
        continue;
      }
    }
    if (!target.existing) {
      await reader.scan(kind);
      if (reader.atCap.has(kind) && !(await evictOne(reader, kind))) {
        outcome.entries.push({
          status: "refused",
          reason: officeNotesCapFull(NOTE_DIRECTORY[kind].replace("/", "")),
        });
        continue;
      }
    }
    const result = await retry<Attempt>(
      async () => {
        const live = await reader.readDocument(kind, id);
        if (live === "unreadable") return { outcome: "refused", reason: OFFICE_NOTES_UNREADABLE };
        if (target.existing && !live)
          return { outcome: "refused", reason: officeNotesUnknownRef(noteRef(kind, id)) };
        const ownerOpen =
          entry.fields.status === "open" &&
          authority.ownerRun &&
          live !== undefined &&
          ownerNamed(authority.words, live.note);
        const merged = mergeEntry(live?.note, entry, {
          ...writer,
          ownerClose: closing && authority.ownerRun,
          ownerReopen: ownerOpen && live !== undefined && isClosed(live.note),
          ownerOpen,
        });
        if (!merged.changed) return { outcome: "unchanged" };
        const committed = await env.memory.commit(
          {
            scope: OFFICE_NOTES_SCOPE,
            botId: env.botId,
            path: notePath(kind, id),
            content: renderNote(merged.note),
            expectedRevision: live?.revision ?? 0,
            sourceRunId: env.sourceRunId,
            sourceThreadId: env.sourceThreadId,
          },
          env.context,
        );
        return {
          outcome: "written",
          status: live ? "updated" : "created",
          stored: {
            id,
            documentId: committed.id,
            kind,
            revision: committed.revision,
            updatedAt: new Date().toISOString(),
            note: merged.note,
          },
          pinned: isOwnerPinned(merged.note) && !(live && isOwnerPinned(live.note)),
        };
      },
      {
        attempts: COMMIT_TRIES,
        delayMs: 20,
        retryable: (error) => error instanceof MemoryRevisionConflictError,
      },
    );
    if (result.outcome === "refused") {
      outcome.entries.push({ ref: noteRef(kind, id), status: "refused", reason: result.reason });
      continue;
    }
    if (result.outcome === "written") {
      await reader.wrote(result.stored);
      outcome.wrote = true;
      outcome.pinned ||= result.pinned;
    }
    outcome.entries.push({
      ref: noteRef(kind, id),
      status: result.outcome === "written" ? result.status : "unchanged",
    });
  }
  if (input.forget?.length) {
    const forgotten = await forgetOfficeNotes(reader, input.forget, authority);
    outcome.forgotten = forgotten.removed;
    outcome.wrote ||= forgotten.removed > 0;
    for (const reason of forgotten.refused) outcome.entries.push({ status: "refused", reason });
  }
  return outcome;
}

/** Removes entries by ref, only when the owner's own words name each one. */
export async function forgetOfficeNotes(
  reader: NotesReader,
  refs: readonly string[],
  authority: NotesAuthority,
): Promise<{ removed: number; refused: string[] }> {
  const { env } = reader;
  const refused: string[] = [];
  let removed = 0;
  for (const raw of refs) {
    const ref = parseRef(raw);
    if (!ref) {
      refused.push(officeNotesUnknownRef(raw));
      continue;
    }
    const stored = await reader.read(ref.kind, ref.id);
    if (!stored) {
      refused.push(officeNotesUnknownRef(raw));
      continue;
    }
    if (!authority.ownerRun) {
      refused.push(OFFICE_NOTES_NOT_OWNER_RUN);
      continue;
    }
    if (
      !ownerNamed(
        authority.words,
        stored.note,
        (stored.note.lists.emails ?? []).map((e) => e.value),
      )
    ) {
      refused.push(OFFICE_NOTES_NOT_NAMED);
      continue;
    }
    const result = await env.memory.remove(
      { scope: OFFICE_NOTES_SCOPE, botId: env.botId, path: notePath(ref.kind, ref.id) },
      env.context,
    );
    if (result.removed) removed += 1;
    reader.changed(ref.kind);
  }
  return { removed, refused };
}

/** Deletes every note of a kind, or all of them, by scope and bot: malformed documents go too. */
export async function forgetAllOfficeNotes(env: NotesEnv, kind: NoteKind | "all"): Promise<number> {
  const { count } = await env.prisma.memoryDocument.deleteMany({
    where: {
      spaceId: env.context.spaceId,
      scope: OFFICE_NOTES_SCOPE,
      botId: env.botId,
      ...(kind === "all" ? {} : { path: { startsWith: NOTE_DIRECTORY[kind] } }),
    },
  });
  return count;
}
