import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import { OFFICE_NOTES_SCOPE } from "@rakazo/contracts";
import type { Note } from "./office-notes.js";
import {
  hasOpenCommitment,
  isClosed,
  isOwnerPinned,
  isRetirable,
  normalizedText,
  notePath,
  renderNote,
  retirableOn,
  sameCommitment,
} from "./office-notes.js";
import type { NotesEnv, StoredNote } from "./office-notes-store.js";
import { NotesReader } from "./office-notes-store.js";

/** Revisions of a note kept beyond the latest, which no retention job needs any more. */
const KEPT_REVISIONS = 3;
const EMAIL_LIST_CAP = 5;

export type TidyOperation =
  | { type: "write"; stored: StoredNote; note: Note }
  /** `after` is the merged note that must be written first, so what this one held is not lost. */
  | { type: "delete"; stored: StoredNote; after?: StoredNote };

export interface TidyPlan {
  operations: TidyOperation[];
  /** The first date an entry that stays becomes retirable, so the tidy can come back for it. */
  rearmOn?: string;
}

const emailsOf = (note: Note) => (note.lists.emails ?? []).map((item) => item.value);

/** People sharing an email are one person: the newest note wins and keeps what the others knew. */
function mergedPerson(winner: Note, others: Note[]): Note {
  const merged = structuredClone(winner);
  for (const other of others) {
    for (const [key, scalar] of Object.entries(other.fields)) {
      const current = merged.fields[key];
      if (!current || (scalar.owner && !current.owner)) merged.fields[key] = scalar;
    }
    for (const [key, items] of Object.entries(other.lists)) {
      const list = merged.lists[key] ?? [];
      for (const item of items) {
        const found = list.find(
          (entry) => normalizedText(entry.value) === normalizedText(item.value),
        );
        if (found) found.owner ||= item.owner;
        else list.push(item);
      }
      merged.lists[key] = list;
    }
    if ((other.fields.lastContact?.value ?? "") > (merged.fields.lastContact?.value ?? "")) {
      for (const key of ["lastContact", "lastContactAbout"]) {
        const scalar = other.fields[key];
        if (scalar && !merged.fields[key]?.owner) merged.fields[key] = scalar;
      }
    }
  }
  merged.lists.emails = (merged.lists.emails ?? []).slice(0, EMAIL_LIST_CAP);
  merged.lists.facts = (merged.lists.facts ?? []).slice(-20);
  return merged;
}

function samePersonGroups(people: StoredNote[]): StoredNote[][] {
  const parent = new Map(people.map((stored) => [stored.id, stored.id]));
  const find = (id: string): string => {
    const up = parent.get(id) ?? id;
    return up === id ? id : find(up);
  };
  const byEmail = new Map<string, string>();
  for (const stored of people) {
    for (const email of emailsOf(stored.note)) {
      const other = byEmail.get(email);
      if (other) parent.set(find(stored.id), find(other));
      else byEmail.set(email, stored.id);
    }
  }
  const groups = new Map<string, StoredNote[]>();
  for (const stored of people) {
    const root = find(stored.id);
    groups.set(root, [...(groups.get(root) ?? []), stored]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

const newestFirst = (a: StoredNote, b: StoredNote) =>
  b.note.updated.localeCompare(a.note.updated) || a.id.localeCompare(b.id);

/** What a tidy changes, from the documents alone. Never closes or deletes an open commitment. */
export function planTidy(
  documents: { people: StoredNote[]; meetings: StoredNote[]; commitments: StoredNote[] },
  today: string,
): TidyPlan {
  const operations: TidyOperation[] = [];
  const gone = new Set<string>();
  const remove = (stored: StoredNote, after?: StoredNote) => {
    gone.add(`${stored.kind}:${stored.id}`);
    operations.push({ type: "delete", stored, ...(after ? { after } : {}) });
  };

  for (const group of samePersonGroups(documents.people)) {
    const [winner, ...losers] = [...group].sort(newestFirst);
    operations.push({
      type: "write",
      stored: winner!,
      note: mergedPerson(
        winner!.note,
        losers.map((loser) => loser.note),
      ),
    });
    for (const loser of losers) remove(loser, winner);
  }

  const open: StoredNote[] = [];
  for (const stored of documents.commitments) {
    if (isClosed(stored.note)) {
      if (isRetirable(stored.note, today, false)) remove(stored);
      continue;
    }
    const duplicate = open.find((kept) =>
      sameCommitment(kept.note, { fields: plain(stored.note) }),
    );
    if (duplicate && !isOwnerPinned(stored.note)) remove(stored);
    else open.push(stored);
  }

  const survives = (stored: StoredNote) => !gone.has(`${stored.kind}:${stored.id}`);
  let rearmOn: string | undefined;
  const keepOrRetire = (stored: StoredNote, hasOpenCommitment: boolean) => {
    if (isRetirable(stored.note, today, hasOpenCommitment)) {
      remove(stored);
      return;
    }
    const due = hasOpenCommitment ? undefined : retirableOn(stored.note);
    if (due && due > today && (!rearmOn || due < rearmOn)) rearmOn = due;
  };
  const openNotes = open.map((commitment) => commitment.note);
  for (const person of documents.people.filter(survives))
    keepOrRetire(person, hasOpenCommitment(person.note, openNotes));
  for (const meeting of documents.meetings)
    keepOrRetire(meeting, hasOpenCommitment(meeting.note, openNotes));
  for (const closed of documents.commitments.filter(
    (stored) => isClosed(stored.note) && survives(stored),
  )) {
    const due = retirableOn(closed.note);
    if (due && due > today && (!rearmOn || due < rearmOn)) rearmOn = due;
  }
  return { operations, ...(rearmOn ? { rearmOn } : {}) };
}

function plain(note: Note): Record<string, string> {
  return Object.fromEntries(
    Object.entries(note.fields).map(([key, scalar]) => [key, scalar.value]),
  );
}

/**
 * Merges duplicates, retires what went stale and prunes old revisions, with no model. Every
 * delete is conditional on the revision that was scanned, and a duplicate is deleted only after
 * the note that absorbed it was written. Whatever a concurrent write changed in the meantime is
 * left for the next tidy, which the queue's retry or the next note arms.
 */
export async function tidyOfficeNotes(env: NotesEnv, today: string): Promise<{ rearmOn?: string }> {
  const reader = new NotesReader(env);
  const [people, meetings, commitments] = await Promise.all([
    reader.scan("person"),
    reader.scan("meeting"),
    reader.scan("commitment"),
  ]);
  const plan = planTidy({ people, meetings, commitments }, today);
  const removed = new Set<string>();
  const unwritten = new Set<string>();
  for (const operation of plan.operations) {
    const { stored } = operation;
    if (operation.type === "delete" && operation.after && unwritten.has(operation.after.documentId))
      continue;
    try {
      if (operation.type === "write") {
        await env.memory.commit(
          {
            scope: OFFICE_NOTES_SCOPE,
            botId: env.botId,
            path: notePath(stored.kind, stored.id),
            content: renderNote(operation.note),
            expectedRevision: stored.revision,
          },
          env.context,
        );
      } else {
        const { removed: gone } = await env.memory.remove(
          {
            id: stored.documentId,
            expectedRevision: stored.revision,
            scope: OFFICE_NOTES_SCOPE,
            botId: env.botId,
            path: notePath(stored.kind, stored.id),
          },
          env.context,
        );
        if (gone) removed.add(stored.documentId);
      }
    } catch (error) {
      if (!(error instanceof MemoryRevisionConflictError)) throw error;
      if (operation.type === "write") unwritten.add(stored.documentId);
    }
  }
  for (const stored of [...people, ...meetings, ...commitments]) {
    if (removed.has(stored.documentId) || stored.revision <= KEPT_REVISIONS) continue;
    await env.prisma.memoryRevision.deleteMany({
      where: {
        documentId: stored.documentId,
        revision: { lt: stored.revision - KEPT_REVISIONS + 1 },
      },
    });
  }
  return plan.rearmOn ? { rearmOn: plan.rearmOn } : {};
}
