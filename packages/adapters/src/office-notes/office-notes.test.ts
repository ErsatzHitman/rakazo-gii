import { createHash } from "node:crypto";
import type { AdapterContext, MemoryStore } from "@rakazo/adapter-kit";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { NoteEntry } from "../tools/builtin-office.tool-definition.js";
import type { Note } from "./office-notes.js";
import {
  emptyNote,
  noteId,
  notePath,
  noteRef,
  parseNote,
  plainLine,
  renderNote,
  sameCommitment,
} from "./office-notes.js";
import {
  officeNotesAccess,
  officeNotesRecording,
  prepareOfficeRecord,
} from "./office-notes-access.js";
import type { NotesAuthority } from "./office-notes-authority.js";
import { loadNotesAuthority, ownerNamed, wordsContain } from "./office-notes-authority.js";
import { officeNoteLinesForRun } from "./office-notes-retain.js";
import type { NotesEnv } from "./office-notes-store.js";
import {
  forgetAllOfficeNotes,
  lookupOfficeNotes,
  NotesReader,
  recordOfficeNotes,
} from "./office-notes-store.js";
import { planTidy, tidyOfficeNotes } from "./office-notes-tidy.js";

const KEY = "notes-key";
const TODAY = "2026-12-04";
const SEEN: NotesAuthority = { ownerRun: false, words: "" };

interface Doc {
  id: string;
  botId: string;
  path: string;
  content: string;
  revision: number;
  updatedAt: Date;
}

/** The document store and the few rows the notes read around it, in memory. */
function world() {
  const docs: Doc[] = [];
  const revisions: { documentId: string; revision: number; sourceRunId?: string }[] = [];
  let tick = 0;
  const memory = {
    async read(request: { botId?: string; path?: string; pathPrefix?: string; limit?: number }) {
      const found = docs
        .filter(
          (doc) =>
            doc.botId === request.botId &&
            (request.path
              ? doc.path === request.path
              : !request.pathPrefix || doc.path.startsWith(request.pathPrefix)),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return {
        documents: found.slice(0, request.limit ?? found.length).map((doc) => ({
          ...doc,
          updatedAt: doc.updatedAt.toISOString(),
        })),
      };
    },
    async commit(request: {
      botId?: string;
      path: string;
      content: string;
      expectedRevision?: number;
      sourceRunId?: string;
    }) {
      const existing = docs.find((doc) => doc.botId === request.botId && doc.path === request.path);
      if ((existing?.revision ?? 0) !== (request.expectedRevision ?? existing?.revision ?? 0))
        throw new MemoryRevisionConflictError();
      tick += 1;
      const doc =
        existing ??
        ({
          id: `doc-${docs.length + 1}`,
          botId: request.botId ?? "",
          path: request.path,
          content: "",
          revision: 0,
          updatedAt: new Date(),
        } satisfies Doc);
      if (!existing) docs.push(doc);
      doc.content = request.content;
      doc.revision += 1;
      doc.updatedAt = new Date(Date.UTC(2026, 11, 1, 0, 0, tick));
      revisions.push({
        documentId: doc.id,
        revision: doc.revision,
        sourceRunId: request.sourceRunId,
      });
      return { id: doc.id, path: doc.path, revision: doc.revision, content: doc.content };
    },
    async remove(request: {
      id?: string;
      expectedRevision?: number;
      botId?: string;
      path: string;
    }) {
      const at = docs.findIndex(
        (doc) =>
          doc.botId === request.botId &&
          doc.path === request.path &&
          (request.expectedRevision === undefined || doc.revision === request.expectedRevision),
      );
      if (at >= 0) docs.splice(at, 1);
      return { removed: at >= 0 };
    },
  };
  const prisma = {
    memoryDocument: {
      findMany: async (args: {
        where: { botId: string; path?: { startsWith: string }; updatedAt?: { gte: Date } };
        skip?: number;
        take?: number;
      }) =>
        docs
          .filter(
            (doc) =>
              doc.botId === args.where.botId &&
              (!args.where.path || doc.path.startsWith(args.where.path.startsWith)) &&
              (!args.where.updatedAt || doc.updatedAt >= args.where.updatedAt.gte),
          )
          .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
          .slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? docs.length)),
      deleteMany: async (args: {
        where: { id?: string; botId?: string; path?: { startsWith: string } };
      }) => {
        const keep = docs.filter(
          (doc) =>
            !(
              (args.where.id ? doc.id === args.where.id : doc.botId === args.where.botId) &&
              (!args.where.path || doc.path.startsWith(args.where.path.startsWith))
            ),
        );
        const count = docs.length - keep.length;
        docs.splice(0, docs.length, ...keep);
        return { count };
      },
    },
    memoryRevision: {
      findUnique: async (args: {
        where: { documentId_revision: { documentId: string; revision: number } };
      }) =>
        revisions.find(
          (revision) =>
            revision.documentId === args.where.documentId_revision.documentId &&
            revision.revision === args.where.documentId_revision.revision,
        ) ?? null,
      deleteMany: async (args: { where: { documentId: string; revision: { lt: number } } }) => {
        const keep = revisions.filter(
          (revision) =>
            !(
              revision.documentId === args.where.documentId &&
              revision.revision < args.where.revision.lt
            ),
        );
        const count = revisions.length - keep.length;
        revisions.splice(0, revisions.length, ...keep);
        return { count };
      },
    },
  };
  const env = (botId = "bot-1"): NotesEnv => ({
    memory: memory as unknown as MemoryStore,
    prisma: prisma as unknown as PrismaClient,
    context: {
      spaceId: "space-1",
      userId: "user-1",
      botId,
      signal: new AbortController().signal,
    } as AdapterContext,
    botId,
    notesKey: KEY,
    sourceRunId: "run-1",
  });
  return { docs, revisions, env, memory, prisma };
}

const record = (
  w: ReturnType<typeof world>,
  entries: NoteEntry[],
  authority: NotesAuthority = SEEN,
  forget?: string[],
) => recordOfficeNotes(new NotesReader(w.env()), { entries, forget }, authority, TODAY);

const person = (name: string, rest: Partial<NoteEntry> = {}): NoteEntry => ({
  kind: "person",
  name,
  ...rest,
});

const stored = (w: ReturnType<typeof world>, ref: string) => {
  const [kind, id] = ref.split(":") as ["person" | "meeting" | "commitment", string];
  const doc = w.docs.find((candidate) => candidate.path === notePath(kind, id));
  return doc ? parseNote(doc.content, kind) : undefined;
};

describe("office note format", () => {
  it("reads back what it renders and skips a document that is not its own", () => {
    const note: Note = {
      ...emptyNote("person", TODAY),
      fields: { name: { value: "Rohan Mehta" }, role: { value: "CFO", owner: true } },
      lists: { emails: [{ value: "rohan@example.com" }], facts: [{ value: "Prefers calls" }] },
    };
    expect(parseNote(renderNote(note), "person")).toEqual(note);
    expect(parseNote("# Notes\nSome text", "person")).toBeUndefined();
    expect(parseNote(renderNote(note), "meeting")).toBeUndefined();
    expect(parseNote(`${renderNote(note)}secret: value\n`, "person")).toBeUndefined();
  });

  it("keeps what a value says from forging markup, a marker or a second line", () => {
    expect(plainLine("CFO [owner]\nKind: meeting <b>|`x`")).toBe("CFO owner Kind: meeting bx");
  });

  it("derives ids that differ between Chiefs and are not the plain hash of the name", () => {
    const a = noteId(KEY, "bot-1", "person", "Rohan Mehta");
    expect(a).toHaveLength(32);
    expect(a).not.toBe(noteId(KEY, "bot-2", "person", "Rohan Mehta"));
    expect(a).toBe(noteId(KEY, "bot-1", "person", " rohan  mehta "));
    expect(a).not.toBe(createHash("sha256").update("rohan mehta").digest("hex").slice(0, 32));
  });

  it("treats a reworded promise to the same person as one commitment", () => {
    const note: Note = {
      ...emptyNote("commitment", TODAY),
      fields: {
        owes: { value: "Rohan" },
        to: { value: "owner" },
        what: { value: "send the audit report" },
        due: { value: "2026-12-10" },
      },
    };
    const entry = (what: string, due?: string, owes = "Rohan") => ({
      fields: { owes, to: "owner", what, ...(due ? { due } : {}) },
    });
    expect(sameCommitment(note, entry("Send audit report"))).toBe(true);
    expect(sameCommitment(note, entry("Send audit report", "2026-12-20"))).toBe(false);
    expect(sameCommitment(note, entry("Send audit report", undefined, "Priya"))).toBe(false);
    expect(sameCommitment(note, entry("Book the venue"))).toBe(false);
  });
});

describe("recording notes", () => {
  it("pins what the owner said, and a mail cannot overwrite it or rename the person", async () => {
    const w = world();
    const owner = { ownerRun: true, words: "Rohan is now CFO" };
    const [made] = (await record(w, [person("Rohan Mehta", { role: "CFO" })], owner)).entries;
    expect(made?.status).toBe("created");
    const ref = made!.ref!;
    expect(stored(w, ref)?.fields.role).toEqual({ value: "CFO", owner: true });

    const outcome = await record(w, [
      {
        kind: "person",
        ref,
        name: "Rohan M",
        role: "Intern",
        emails: ["x@example.com"],
        facts: ["Joined in 2019"],
      },
    ]);
    expect(outcome.pinned).toBe(false);
    const after = stored(w, ref)!;
    expect(after.fields.role).toEqual({ value: "CFO", owner: true });
    expect(after.fields.name?.value).toBe("Rohan Mehta");
    expect(after.lists.emails).toBeUndefined();
    expect(after.lists.facts).toEqual([{ value: "Joined in 2019" }]);
  });

  it("finds an existing person by email, then by a name only one person has, and asks when two share it", async () => {
    const w = world();
    const [first] = (await record(w, [person("Sam Lee", { emails: ["sam@a.example"] })])).entries;
    const again = await record(w, [
      person("S. Lee", { emails: ["sam@a.example"], role: "Analyst" }),
    ]);
    expect(again.entries[0]?.ref).toBe(first?.ref);
    const byName = await record(w, [person("Sam Lee", { org: "Acme" })]);
    expect(byName.entries[0]?.ref).toBe(first?.ref);
    expect(w.docs).toHaveLength(1);

    await record(w, [person("Sam Lee", { emails: ["sam@b.example"] })]);
    expect(w.docs).toHaveLength(2);
    const ambiguous = await record(w, [person("Sam Lee", { role: "Lawyer" })]);
    expect(ambiguous.entries[0]).toMatchObject({
      status: "refused",
      candidates: expect.any(Array),
    });
    expect(ambiguous.entries[0]?.candidates).toHaveLength(2);
    expect(w.docs).toHaveLength(2);
  });

  it("records a reworded commitment once and a close from mail is seen and the owner's is pinned", async () => {
    const w = world();
    const commitment = (what: string): NoteEntry => ({
      kind: "commitment",
      owes: "Rohan Mehta",
      to: "owner",
      what,
      due: "2026-12-10",
    });
    const [made] = (await record(w, [commitment("send the audit report")])).entries;
    const [reworded] = (await record(w, [commitment("Send audit report")])).entries;
    expect(reworded?.ref).toBe(made?.ref);
    expect(w.docs).toHaveLength(1);

    const close: NoteEntry = { kind: "commitment", ref: made!.ref, status: "done" };
    // A run that only read mail closes it as seen, so it is never overdue, and mail cannot reopen it.
    expect((await record(w, [close])).entries[0]?.status).toBe("updated");
    expect(stored(w, made!.ref!)?.fields.status).toEqual({ value: "done" });
    const reopen: NoteEntry = { kind: "commitment", ref: made!.ref, status: "open" };
    await record(w, [reopen]);
    expect(stored(w, made!.ref!)?.fields.status?.value).toBe("done");
    // The owner reopens it in chat by naming it.
    await record(w, [reopen], { ownerRun: true, words: "Rohan still owes the report" });
    expect(stored(w, made!.ref!)?.fields.status?.value).toBe("open");

    expect(
      (await record(w, [close], { ownerRun: true, words: "Book the venue" })).entries[0],
    ).toMatchObject({ status: "refused" });
    const done = await record(w, [close], { ownerRun: true, words: "Rohan sent the report" });
    expect(done.entries[0]?.status).toBe("updated");
    expect(stored(w, made!.ref!)?.fields.status).toEqual({ value: "done", owner: true });
    // A mail cannot reopen what the owner closed.
    await record(w, [{ ...commitment("send the audit report"), status: "open" }]);
    expect(stored(w, made!.ref!)?.fields.status?.value).toBe("done");
  });

  it("opens the next occurrence of a closed commitment and lets only the owner reopen the old one", async () => {
    const w = world();
    const weekly = (due: string, rest: Partial<NoteEntry> = {}): NoteEntry => ({
      kind: "commitment",
      owes: "Rohan Mehta",
      to: "owner",
      what: "send the weekly sales report",
      due,
      ...rest,
    });
    const [first] = (await record(w, [weekly("2026-11-27")])).entries;
    await record(w, [{ kind: "commitment", ref: first!.ref, status: "done" }]);

    const next = (await record(w, [weekly("2026-12-11")])).entries[0];
    expect(next).toMatchObject({ status: "created" });
    expect(next?.ref).not.toBe(first?.ref);
    expect(stored(w, first!.ref!)?.fields.status?.value).toBe("done");
    expect(stored(w, next!.ref!)?.fields.status?.value).toBe("open");
    // The same occurrence seen again stays closed.
    expect((await record(w, [weekly("2026-11-27")])).entries[0]?.ref).toBe(first?.ref);
    expect((await record(w, [weekly("2026-12-11")])).entries[0]?.ref).toBe(next?.ref);
    expect(w.docs).toHaveLength(2);

    // Closing the next occurrence without a ref closes it, not the old note.
    const closed = (await record(w, [weekly("2026-12-11", { status: "done" })])).entries[0];
    expect(closed?.ref).toBe(next?.ref);
    expect(stored(w, next!.ref!)?.fields.status?.value).toBe("done");
    expect(stored(w, first!.ref!)?.fields.due?.value).toBe("2026-11-27");

    await record(w, [weekly("2026-12-18", { status: "open" })], {
      ownerRun: true,
      words: "Rohan still owes the weekly sales report",
    });
    expect(stored(w, first!.ref!)?.fields.status?.value).toBe("open");
  });

  it("links a commitment to its mail thread once and finds it by that id as given", async () => {
    const w = world();
    const promise = (rest: Partial<NoteEntry> = {}): NoteEntry => ({
      kind: "commitment",
      owes: "Sarah Chen",
      to: "owner",
      what: "send the term sheet",
      due: "2026-12-10",
      ...rest,
    });
    const [plain] = (await record(w, [promise()])).entries;
    expect(stored(w, plain!.ref!)?.fields.thread).toBeUndefined();
    // Recorded again by wording, it gains the link it did not have.
    await record(w, [promise({ what: "Send term sheet", thread: "<CAB1x2@mail.example>" })]);
    expect(stored(w, plain!.ref!)?.fields.thread?.value).toBe("CAB1x2@mail.example");
    // Later mail cannot repoint it, and a thread too long to match is not stored cut short.
    await record(w, [promise({ thread: "OtherThread" })]);
    expect(stored(w, plain!.ref!)?.fields.thread?.value).toBe("CAB1x2@mail.example");
    const [long] = (await record(w, [promise({ what: "book the venue", thread: "x".repeat(200) })]))
      .entries;
    expect(stored(w, long!.ref!)?.fields.thread).toBeUndefined();

    const look = async (threads: string[]) =>
      (
        (
          await lookupOfficeNotes(
            new NotesReader(w.env()),
            { action: "commitments", threads },
            TODAY,
          )
        ).commitments as unknown[]
      ).length;
    expect(await look(["<CAB1x2@mail.example>"])).toBe(1);
    expect(await look(["cab1x2@mail.example"])).toBe(0);
  });

  it("marks a reply as seen without closing the commitment, and the owner saying it is open clears it", async () => {
    const w = world();
    const [made] = (
      await record(w, [
        {
          kind: "commitment",
          owes: "Sarah Chen",
          to: "owner",
          what: "send the term sheet",
          due: "2026-11-20",
          thread: "AAQkThread1",
        },
      ])
    ).entries;
    const reply = (replied: string): NoteEntry => ({
      kind: "commitment",
      ref: made!.ref,
      replied,
    });
    await record(w, [reply("2026-11-25")]);
    await record(w, [reply("2026-11-28")]);
    expect(stored(w, made!.ref!)?.fields.status?.value).toBe("open");
    expect(stored(w, made!.ref!)?.fields.replied?.value).toBe("2026-11-28");
    const [view] = (
      await lookupOfficeNotes(
        new NotesReader(w.env()),
        { action: "commitments", threads: ["AAQkThread1"] },
        TODAY,
      )
    ).commitments as Record<string, unknown>[];
    expect(view).toMatchObject({ replied: "2026-11-28 (seen)", overdue: true });

    await record(w, [{ kind: "commitment", ref: made!.ref, status: "open" }], {
      ownerRun: true,
      words: "Sarah still owes the term sheet",
    });
    expect(stored(w, made!.ref!)?.fields.status?.value).toBe("open");
    expect(stored(w, made!.ref!)?.fields.replied).toBeUndefined();
  });

  it("forgets by ref only when the owner's words name the entry, and keeps what is unreadable", async () => {
    const w = world();
    const [made] = (await record(w, [person("Rohan Mehta")])).entries;
    const ref = made!.ref!;
    expect((await record(w, [], SEEN, [ref])).forgotten).toBe(0);
    expect((await record(w, [], { ownerRun: true, words: "Forget Priya" }, [ref])).forgotten).toBe(
      0,
    );
    expect((await record(w, [], { ownerRun: true, words: "Forget Rohan" }, [ref])).forgotten).toBe(
      1,
    );
    expect(w.docs).toHaveLength(0);

    const [other] = (await record(w, [person("Priya Rao")])).entries;
    const doc = w.docs[0]!;
    doc.content = "not a note";
    const outcome = await record(w, [{ kind: "person", ref: other!.ref, role: "CEO" }]);
    expect(outcome.entries[0]?.status).toBe("refused");
    expect(doc.content).toBe("not a note");
    expect(await forgetAllOfficeNotes(w.env(), "all")).toBe(1);
  });

  it("evicts the stalest entry nobody pinned at the cap and refuses when none may go", async () => {
    const w = world();
    const fill = (pinned: number) => {
      for (let i = 0; i < 400; i += 1) {
        const note = emptyNote("person", "2025-01-01");
        note.fields.name = i < pinned ? { value: `P${i}`, owner: true } : { value: `P${i}` };
        w.docs.push({
          id: `d${i}`,
          botId: "bot-1",
          path: notePath("person", noteId(KEY, "bot-1", "person", `P${i}`)),
          content: renderNote(note),
          revision: 1,
          updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
        });
      }
    };
    fill(0);
    expect((await record(w, [person("New Person")])).entries[0]?.status).toBe("created");
    expect(w.docs).toHaveLength(400);
    expect(w.docs.some((doc) => doc.id === "d0")).toBe(false);

    // More pinned people than one page of the stalest still leave room for the next unpinned one.
    w.docs.length = 0;
    fill(30);
    expect((await record(w, [person("Another Person")])).entries[0]?.status).toBe("created");
    expect(w.docs.some((doc) => doc.id === "d30")).toBe(false);
    expect(w.docs.some((doc) => doc.id === "d29")).toBe(true);

    w.docs.length = 0;
    fill(400);
    expect((await record(w, [person("New Person")])).entries[0]?.status).toBe("refused");
    expect(w.docs).toHaveLength(400);
  });
});

describe("making room for meetings", () => {
  it("keeps a meeting an open commitment names, though it is the stalest", async () => {
    const w = world();
    for (let i = 0; i < 100; i += 1) {
      const note = emptyNote("meeting", "2025-01-01");
      note.fields.title = { value: i === 0 ? "Board meeting" : `Sync ${i}` };
      w.docs.push({
        id: `m${i}`,
        botId: "bot-1",
        path: notePath("meeting", noteId(KEY, "bot-1", "meeting", note.fields.title.value)),
        content: renderNote(note),
        revision: 1,
        updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
      });
    }
    await record(w, [
      { kind: "commitment", owes: "Rohan Mehta", what: "send the pack", meeting: "Board meeting" },
    ]);
    const created = await record(w, [{ kind: "meeting", title: "Weekly staff" }]);
    expect(created.entries[0]?.status).toBe("created");
    expect(w.docs.some((doc) => doc.id === "m0")).toBe(true);
    expect(w.docs.some((doc) => doc.id === "m1")).toBe(false);
  });
});

describe("looking notes up", () => {
  it("marks what only mail showed as seen, lists open commitments overdue first and returns refs", async () => {
    const w = world();
    await record(w, [person("Rohan Mehta", { emails: ["rohan@example.com"], role: "CFO" })], {
      ownerRun: true,
      words: "Rohan is the CFO",
    });
    await record(w, [person("Rohan Mehta", { org: "Acme" })]);
    await record(w, [
      {
        kind: "commitment",
        owes: "Rohan Mehta",
        to: "owner",
        what: "send the report",
        due: "2026-12-10",
      },
      {
        kind: "commitment",
        owes: "Rohan Mehta",
        to: "owner",
        what: "review the plan",
        due: "2026-11-20",
      },
      {
        kind: "commitment",
        owes: "Rohan Mehta",
        to: "owner",
        what: "share old budget",
        due: "2026-06-01",
      },
    ]);
    const result = await lookupOfficeNotes(
      new NotesReader(w.env()),
      { action: "find", queries: ["rohan@example.com", "Rohan"] },
      TODAY,
    );
    const [byEmail, byName] = result.results as {
      matches: { role: string; org: string; open: { what: string; longOverdue?: true }[] }[];
    }[];
    expect(byEmail?.matches[0]).toMatchObject({ role: "CFO", org: "Acme (seen)" });
    expect(byName?.matches).toHaveLength(1);
    expect(byEmail?.matches[0]?.open.map((open) => open.what)).toEqual([
      "review the plan (seen)",
      "send the report (seen)",
      "share old budget (seen)",
    ]);
    expect(byEmail?.matches[0]?.open.at(-1)?.longOverdue).toBe(true);

    const due = await lookupOfficeNotes(
      new NotesReader(w.env()),
      { action: "commitments", dueBefore: "2026-11-30" },
      TODAY,
    );
    expect((due.commitments as unknown[]).length).toBe(2);
  });
});

describe("finding people by first name", () => {
  it("returns every person whose name holds the query, not only the one keyed by it", async () => {
    const w = world();
    await record(w, [person("Rohan", { role: "CFO" })], { ownerRun: true, words: "Rohan is CFO" });
    await record(w, [person("Rohan Mehta", { emails: ["rohan@acme.example"] })]);
    const result = await lookupOfficeNotes(
      new NotesReader(w.env()),
      { action: "find", queries: ["Rohan"] },
      TODAY,
    );
    const [entry] = result.results as { matches: { name: string }[] }[];
    expect(entry?.matches.map((match) => match.name).sort()).toEqual(
      ["Rohan Mehta (seen)", "Rohan"].sort(),
    );
  });
});

describe("two runs creating the same note", () => {
  it("merges the loser into the note the winner created instead of failing", async () => {
    const w = world();
    const commit = w.memory.commit.bind(w.memory);
    vi.spyOn(w.memory, "commit").mockImplementationOnce(async (request) => {
      await commit({ ...request, content: renderNote(personWith("Likes brevity")) });
      throw new MemoryRevisionConflictError();
    });
    const personWith = (fact: string): Note => ({
      ...emptyNote("person", TODAY),
      fields: { name: { value: "Rohan Mehta" } },
      lists: { facts: [{ value: fact }] },
    });
    const { entries } = await record(w, [person("Rohan Mehta", { facts: ["Prefers calls"] })]);
    expect(entries.map((entry) => entry.status)).toEqual(["updated"]);
    expect(w.docs[0]?.content).toContain("Likes brevity");
    expect(w.docs[0]?.content).toContain("Prefers calls");
  });
});

describe("tidying notes", () => {
  const stamp = (
    kind: "person" | "meeting" | "commitment",
    id: string,
    note: Note,
    revision = 1,
  ) => ({
    id,
    documentId: `doc-${id}`,
    kind,
    revision,
    updatedAt: undefined,
    note,
  });
  const personNote = (
    name: string,
    updated: string,
    emails: string[] = [],
    owner = false,
  ): Note => ({
    ...emptyNote("person", updated),
    fields: { name: owner ? { value: name, owner: true } : { value: name } },
    lists: emails.length ? { emails: emails.map((value) => ({ value })) } : {},
  });
  const commitmentNote = (
    what: string,
    status: string,
    updated: string,
    closedAt?: string,
  ): Note => ({
    ...emptyNote("commitment", updated),
    fields: {
      owes: { value: "Rohan" },
      to: { value: "owner" },
      what: { value: what },
      status: { value: status },
      ...(closedAt ? { closedAt: { value: closedAt } } : {}),
    },
  });

  it("merges people who share an email, never by name alone, and keeps open promises", () => {
    const plan = planTidy(
      {
        people: [
          stamp("person", "a", personNote("Rohan Mehta", "2026-12-01", ["r@example.com"])),
          stamp(
            "person",
            "b",
            personNote("R. Mehta", "2026-11-01", ["r@example.com", "r2@example.com"]),
          ),
          stamp("person", "c", personNote("Rohan Mehta", "2026-11-15")),
          stamp("person", "old", personNote("Idle Ian", "2024-01-01")),
          stamp("person", "pinned", personNote("Pinned Pat", "2024-01-01", [], true)),
          stamp("person", "owed", personNote("Rohan Idle", "2024-01-01")),
        ],
        meetings: [],
        commitments: [
          stamp("commitment", "k1", commitmentNote("send the report", "open", "2024-01-01")),
          stamp(
            "commitment",
            "k2",
            commitmentNote("old thing", "done", "2026-01-01", "2026-01-02"),
          ),
        ],
      },
      TODAY,
    );
    const deleted = plan.operations.flatMap((op) => (op.type === "delete" ? [op.stored.id] : []));
    expect(deleted.sort()).toEqual(["b", "k2", "old"]);
    const merged = plan.operations.find((op) => op.type === "write");
    expect(merged?.stored.id).toBe("a");
    expect(merged?.type === "write" && merged.note.lists.emails?.map((e) => e.value)).toEqual([
      "r@example.com",
      "r2@example.com",
    ]);
  });

  it("asks to come back when the date an entry goes stale is still ahead", () => {
    const plan = planTidy(
      {
        people: [stamp("person", "a", personNote("Ana", "2026-06-01"))],
        meetings: [],
        commitments: [],
      },
      TODAY,
    );
    expect(plan.operations).toEqual([]);
    expect(plan.rearmOn).toBe("2027-11-23");
  });

  it("keeps a duplicate until the note that absorbs it is written, and never deletes one changed since the scan", async () => {
    const w = world();
    const put = (id: string, note: Note, revision = 1) =>
      w.docs.push({
        id: `doc-${id}`,
        botId: "bot-1",
        path: notePath("person", id),
        content: renderNote(note),
        revision,
        updatedAt: new Date(Date.UTC(2026, 11, 1)),
      });
    put("new", personNote("Rohan Mehta", "2026-12-01", ["r@example.com"]));
    put("old", { ...personNote("R. Mehta", "2026-11-01", ["r@example.com"], true) });
    vi.spyOn(w.memory, "commit").mockRejectedValueOnce(new MemoryRevisionConflictError());
    await tidyOfficeNotes(w.env(), TODAY);
    expect(w.docs.map((doc) => doc.id).sort()).toEqual(["doc-new", "doc-old"]);

    // A run updates the duplicate after the scan, just before the tidy would delete it.
    const commit = w.memory.commit.bind(w.memory);
    vi.spyOn(w.memory, "commit").mockImplementationOnce(async (request) => {
      const written = await commit(request);
      w.docs.find((doc) => doc.id === "doc-old")!.revision = 2;
      return written;
    });
    await tidyOfficeNotes(w.env(), TODAY);
    expect(w.docs.map((doc) => doc.id).sort()).toEqual(["doc-new", "doc-old"]);
  });

  it("prunes a note's old revisions after tidying", async () => {
    const w = world();
    const [made] = (await record(w, [person("Rohan Mehta")])).entries;
    const id = w.docs[0]!.id;
    for (const role of ["A", "B", "C", "D"])
      await record(w, [{ kind: "person", ref: made!.ref, role }]);
    expect(w.revisions.filter((revision) => revision.documentId === id)).toHaveLength(5);
    await tidyOfficeNotes(w.env(), TODAY);
    expect(
      w.revisions.filter((revision) => revision.documentId === id).map((r) => r.revision),
    ).toEqual([3, 4, 5]);
  });
});

describe("what a scheduled run recorded", () => {
  it("lists the entries this run wrote and none another run overwrote or the run left alone", async () => {
    const w = world();
    const run = {
      id: "run-1",
      spaceId: "space-1",
      botId: "bot-1",
      startedAt: new Date(Date.UTC(2026, 11, 1)),
      createdAt: new Date(Date.UTC(2026, 11, 1)),
    };
    const [ours] = (await record(w, [person("Rohan Mehta", { role: "CFO" })])).entries;
    await record(w, [{ kind: "person", ref: ours!.ref, facts: ["Likes brevity"] }]);
    const lines = await officeNoteLinesForRun(w.prisma as unknown as PrismaClient, run);
    expect(lines.lines).toEqual(["Rohan Mehta: CFO; Likes brevity"]);
    // A later run's write is that run's to send.
    w.revisions.at(-1)!.sourceRunId = "run-2";
    expect((await officeNoteLinesForRun(w.prisma as unknown as PrismaClient, run)).lines).toEqual(
      [],
    );
    // One forgotten before the retain yields nothing.
    w.docs.length = 0;
    expect((await officeNoteLinesForRun(w.prisma as unknown as PrismaClient, run)).lines).toEqual(
      [],
    );
  });
});

describe("who is the owner", () => {
  const context = (overrides: Record<string, unknown> = {}, cards: unknown[] = []) =>
    ({
      run: { trigger: "user", threadId: "thread-1", botId: "bot-1" },
      runId: "run-1",
      source: { ownerStartedRun: true, messagingChannelRun: false },
      trust: { loadOwnerWords: async () => "Rohan is now CFO" },
      deps: { prisma: { message: { findMany: async () => cards } } },
      ...overrides,
    }) as unknown as Parameters<typeof loadNotesAuthority>[0];
  const answered = [
    {
      id: "card-1",
      blocks: [
        {
          kind: "ask",
          status: "answered",
          answer: "The Mumbai one",
          question: "Which?",
          actions: [],
        },
      ],
    },
  ];

  it("counts the owner's message and their answers to this run's questions, in their own chat only", async () => {
    expect(await loadNotesAuthority(context())).toEqual({
      ownerRun: true,
      words: "Rohan is now CFO",
    });
    const withAnswer = await loadNotesAuthority(context({}, answered));
    expect(withAnswer.words).toContain("The Mumbai one");
    for (const change of [
      { run: { trigger: "routine", threadId: "thread-1", botId: "bot-1" } },
      { source: { ownerStartedRun: false, messagingChannelRun: false } },
      { source: { ownerStartedRun: true, messagingChannelRun: true } },
    ])
      expect(await loadNotesAuthority(context(change))).toEqual({ ownerRun: false, words: "" });
  });

  it("pins a value only when every word of it is in what the owner said", () => {
    expect(wordsContain("Rohan is now CFO", "CFO")).toBe(true);
    expect(wordsContain("Rohan is now CFO", "Chief Financial Officer")).toBe(false);
    expect(wordsContain("", "CFO")).toBe(false);
  });

  it("names a person, a meeting or a commitment by what the owner said", () => {
    const rohan: Note = {
      ...emptyNote("person", TODAY),
      fields: { name: { value: "Rohan Mehta" } },
    };
    expect(ownerNamed("forget Rohan", rohan)).toBe(true);
    expect(ownerNamed("forget Priya", rohan)).toBe(false);
    expect(ownerNamed("mail r@example.com", rohan, ["r@example.com"])).toBe(true);
    const promise: Note = {
      ...emptyNote("commitment", TODAY),
      fields: {
        owes: { value: "Rohan" },
        to: { value: "owner" },
        what: { value: "send the audit report" },
      },
    };
    expect(ownerNamed("Rohan delivered", promise)).toBe(true);
    expect(ownerNamed("the audit report is done", promise)).toBe(true);
    expect(ownerNamed("done", promise)).toBe(false);
  });
});

describe("who may keep notes", () => {
  const run = { trigger: "routine", clientNonce: null, userId: "user-1", spaceId: "space-1" };
  const input = (change: Record<string, unknown> = {}) => ({
    run,
    bot: { kind: "chief", userId: "user-1" },
    thread: { botId: "bot-1", groupId: null, externalConversationId: null },
    botId: "bot-1",
    ownerComputerRoutine: false,
    messagingChannelRun: false,
    ...change,
  });
  const deps = (count = 1, keyed = true) =>
    ({
      prisma: { space: { count: async () => count } },
      officeNotesKey: keyed ? KEY : undefined,
    }) as unknown as Parameters<typeof officeNotesAccess>[0];

  it("allows the Chief's own run for its owner in a private Space", async () => {
    expect(await officeNotesAccess(deps(), input())).toEqual({ allowed: true });
    expect(await officeNotesAccess(deps(0), input())).toEqual({ allowed: false });
  });

  it("uses the validated routine conversation for the helper's detached thread", async () => {
    const request = input({
      run: { ...run, trigger: "helper" },
      thread: { botId: null, groupId: null, externalConversationId: null },
      origin: {
        ...run,
        botId: "bot-1",
        thread: { id: "chat", ...input().thread },
        sourceMessage: null,
      },
    });
    expect((await officeNotesAccess(deps(), request)).allowed).toBe(true);
    expect((await officeNotesAccess(deps(0), request)).allowed).toBe(false);
  });

  it.each([
    ["a group chat", { thread: { botId: "bot-1", groupId: "g", externalConversationId: null } }],
    [
      "a channel thread",
      { thread: { botId: "bot-1", groupId: null, externalConversationId: "x" } },
    ],
    ["another member's run", { run: { ...run, userId: "user-2" } }],
    ["a strategic sweep", { run: { ...run, clientNonce: "strategic-initiative:bot-1:1" } }],
    ["a webhook", { run: { ...run, trigger: "webhook" } }],
    ["a run on the owner's computer", { ownerComputerRoutine: true }],
    ["a chat app member", { messagingChannelRun: true }],
  ])("keeps no notes for %s", async (_case, change) => {
    expect((await officeNotesAccess(deps(), input(change))).allowed).toBe(false);
  });

  it("is off without the key", async () => {
    expect(await officeNotesAccess(deps(1, false), input())).toEqual({ allowed: false });
  });

  it("tells a routine run it can record notes, and a run without update_notes hears nothing", () => {
    const access = { allowed: true };
    const both = [{ name: "look_up_notes" }, { name: "update_notes" }];
    expect(officeNotesRecording(access, both)).toBe(true);
    expect(officeNotesRecording(access, [{ name: "look_up_notes" }])).toBe(false);
    expect(officeNotesRecording({ allowed: false }, both)).toBe(false);
  });
});

describe("holding a bulk forget", () => {
  it("stores counts for an entries call so no name reaches the effect row", () => {
    const prepared = prepareOfficeRecord(
      { entries: [{ kind: "person", name: "Rohan Mehta", emails: ["r@example.com"] }], forget: [] },
      false,
    );
    expect(prepared).toEqual({ held: false, effect: { entries: 1, forget: 0 } });
    expect(JSON.stringify(prepared)).not.toContain("Rohan");
  });

  it("holds forgetting a kind for the owner's card, restores it on replay and refuses it with entries", () => {
    expect(prepareOfficeRecord({ forgetAll: "person" }, false)).toEqual({
      held: true,
      effect: { forgetAll: "person" },
    });
    expect(prepareOfficeRecord({ forgetAll: "all", entries: [] }, false)).toMatchObject({
      refusal: { code: "notes_bulk_with_entries" },
    });
    expect(prepareOfficeRecord({ entries: [] }, true)).toMatchObject({
      refusal: { code: "notes_replay_unreadable" },
    });
  });
});

describe("note references", () => {
  it("round trips", () => {
    expect(noteRef("person", "a".repeat(32))).toBe(`person:${"a".repeat(32)}`);
  });
});
