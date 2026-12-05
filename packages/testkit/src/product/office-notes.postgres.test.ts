import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AdapterContext, AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { ExportManifest } from "@rakazo/contracts";
import { OFFICE_NOTES_SCOPE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chiefBot, legacyBot } from "../fixture-bots.js";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeNotes = hasDb ? describe : describe.skip;

const CALL_MARKER = "call update_notes with ";

/** Calls update_notes with the JSON a message carries, which is what a model's tool call is. */
class NotesRuntime extends ScriptedAgentRuntime {
  override async *run(
    request: AgentRunRequest,
    context?: Partial<AdapterContext>,
  ): AsyncIterable<AgentRuntimeEvent> {
    const at = request.prompt.indexOf(CALL_MARKER);
    if (at < 0) {
      yield* super.run(request, context);
      return;
    }
    const [json = ""] = request.prompt.slice(at + CALL_MARKER.length).split("\n");
    const args = JSON.parse(json) as Record<string, unknown>;
    yield* super.run(
      {
        ...request,
        script: [
          { assistant: "Noted.", toolCalls: [{ name: "update_notes", args }], complete: true },
        ],
      },
      context,
    );
  }
}

describeNotes("the Chief's notes", () => {
  let app: App;
  let prisma: PrismaClient;
  let stop: () => Promise<void>;
  let seed: PrismaClient;
  const stamp = Date.now();
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-office-notes-"));

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      runtime: new NotesRuntime(),
    });
    app = handles.app;
    prisma = asSystem(handles.prisma);
    seed = handles.prisma;
    stop = handles.stop;
  });

  afterAll(async () => {
    await stop?.();
  });

  async function sendAndWait(cookie: string, botId: string, text: string) {
    const { runId } = await rpc<{ runId: string }>(app, cookie, "threads/send", { botId, text });
    await vi.waitFor(
      async () => {
        const run = await prisma.run.findUniqueOrThrow({
          where: { id: runId },
          select: { status: true, error: true },
        });
        if (!["completed", "failed", "cancelled"].includes(run.status)) throw new Error("running");
        expect(run).toMatchObject({ status: "completed" });
      },
      { timeout: 20_000, interval: 50 },
    );
    return runId;
  }

  it("keeps notes the Chief wrote out of memory lists, edits, removals and exports", async () => {
    const cookie = await signup(app, `office-notes-${stamp}@rakazo.test`, "Notes Owner");
    const chief = await chiefBot((procedure, input) => rpc(app, cookie, procedure, input));
    const entries = [
      {
        kind: "person",
        name: "Rohan Mehta",
        role: "CFO",
        emails: ["rohan@example.test"],
      },
    ];
    const runId = await sendAndWait(
      cookie,
      chief.id,
      `${CALL_MARKER}${JSON.stringify({ entries })}`,
    );

    const notes = await prisma.memoryDocument.findMany({
      where: { botId: chief.id, scope: OFFICE_NOTES_SCOPE },
    });
    expect(notes).toHaveLength(1);
    const note = notes[0]!;
    expect(note.path).toMatch(/^people\/[0-9a-f]{32}\.md$/);
    expect(note.content).toContain("CFO");

    // A request names no one: the effect row holds counts, not the person.
    const effects = await prisma.externalEffect.findMany({ where: { runId } });
    expect(JSON.stringify(effects)).not.toContain("Rohan");

    const listed = await rpc<Array<{ id: string }>>(app, cookie, "memory/list", {});
    expect(listed.map((doc) => doc.id)).not.toContain(note.id);
    const forChief = await rpc<Array<{ id: string }>>(app, cookie, "memory/list", {
      botId: chief.id,
    });
    expect(forChief.map((doc) => doc.id)).not.toContain(note.id);
    for (const scope of ["bot", "user"]) {
      const scoped = await rpc<Array<{ id: string }>>(app, cookie, "memory/list", { scope });
      expect(scoped.map((doc) => doc.id)).not.toContain(note.id);
    }

    expect(
      (await raw(app, cookie, "memory/update", { documentId: note.id, content: "x" })).ok,
    ).toBe(false);
    expect((await raw(app, cookie, "memory/remove", { documentId: note.id })).ok).toBe(false);

    const markdown = await rpc<string>(app, cookie, "memory/exportMarkdown", { botId: chief.id });
    expect(markdown).not.toContain("Rohan");
    const exported = await rpc<ExportManifest>(app, cookie, "export/bot", { botId: chief.id });
    // The request's own text is in the exported history, so only the memory part is checked.
    expect(JSON.stringify(exported.memory)).not.toContain("Rohan");
    expect(exported.memory.map((doc) => doc.path)).not.toContain(note.path);

    // Every refusal left the note as the Chief wrote it.
    expect(await prisma.memoryDocument.findUniqueOrThrow({ where: { id: note.id } })).toMatchObject(
      { content: note.content, revision: note.revision },
    );
  });

  it("deletes a removed bot's notes instead of archiving them into the owner's memory", async () => {
    const cookie = await signup(app, `office-notes-bot-${stamp}@rakazo.test`, "Notes Remover");
    const bot = await legacyBot(seed, (procedure, input) => rpc(app, cookie, procedure, input), {
      name: "Keeper",
      description: "",
      instructions: "",
    });
    const owner = await prisma.bot.findUniqueOrThrow({
      where: { id: bot.id },
      select: { spaceId: true, userId: true },
    });
    const document = (scope: string, docPath: string) =>
      prisma.memoryDocument.create({
        data: { ...owner, botId: bot.id, scope, path: docPath, content: `${scope} content` },
      });
    await document(OFFICE_NOTES_SCOPE, `people/${"a".repeat(32)}.md`);
    await document("bot", "kept.md");

    await rpc(app, cookie, "bots/remove", { botId: bot.id, deleteMemories: false });

    const archived = await prisma.memoryDocument.findMany({
      where: { spaceId: owner.spaceId, path: { contains: "/" } },
      select: { scope: true, path: true },
    });
    expect(archived.filter((doc) => doc.path.endsWith("kept.md"))).toEqual([
      { scope: "user", path: expect.stringContaining("kept.md") },
    ]);
    expect(archived.some((doc) => doc.path.includes("a".repeat(32)))).toBe(false);
    expect(
      await prisma.memoryDocument.count({
        where: { spaceId: owner.spaceId, scope: OFFICE_NOTES_SCOPE },
      }),
    ).toBe(0);
  });
});

async function signup(app: App, email: string, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "test-password-123", name }),
  });
  expect(response.status).toBeLessThan(400);
  return sessionCookieHeader(response);
}

async function raw(app: App, cookie: string, proc: string, body: unknown = {}) {
  return app.request(`/rpc/${proc}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ json: body }),
  });
}

async function rpc<T>(app: App, cookie: string, proc: string, body: unknown = {}): Promise<T> {
  const res = await raw(app, cookie, proc, body);
  const text = await res.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${proc} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}
