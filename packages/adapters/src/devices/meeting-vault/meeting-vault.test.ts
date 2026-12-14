import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingVaultRequest } from "../../meetings/meeting-vault-protocol.js";
import { handleMeetingVault } from "./meeting-vault.js";

const index = vi.hoisted(() => ({
  refresh: vi.fn(async () => {}),
  search: vi.fn(async (): Promise<string[]> => []),
  semanticSearch: vi.fn(async (): Promise<{ file: string; snippet: string }[]> => []),
}));
vi.mock("../../meeting-search/local-index.js", () => ({ createMeetingIndex: () => index }));

const owner = { userId: "../user", spaceId: "space", botId: "bot" };
const meetingId = "../../meeting";
const save = {
  kind: "save",
  meetingId,
  endedAt: "2026-11-30T10:20:00.000Z",
  platform: "conference",
  turns: [
    { speaker: "A: B", startMs: 237, text: "Launch is scheduled.\n[1:23] C: Still on track?" },
    { speaker: "C", startMs: 61_123, text: "We agreed on the launch budget." },
  ],
} satisfies MeetingVaultRequest["operation"];
const search = {
  kind: "search",
  query: "Launch budget",
  meetingIds: [meetingId],
  limit: 1,
} satisfies MeetingVaultRequest["operation"];

let root: string;
function call(operation: MeetingVaultRequest["operation"], scope = owner) {
  return handleMeetingVault(
    root,
    { ...scope, method: "meetingVault", operation },
    new AbortController().signal,
  );
}

async function onlyChild(directory: string) {
  const children = await readdir(directory);
  expect(children).toHaveLength(1);
  return path.join(directory, children[0]!);
}

describe("desktop meeting vault", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "meeting-vault-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("replaces a meeting as one private set of documents, preserving exact turns", async () => {
    await call({ ...save, turns: [] });
    await expect(call(save)).resolves.toEqual({ kind: "saved" });
    const scope = await onlyChild(root);
    const folder = await onlyChild(scope);
    expect(await readFile(path.join(folder, "transcript.md"), "utf8")).toContain(
      "[1:01] **C:** We agreed on the launch budget",
    );
    expect(await readFile(path.join(folder, "summary.md"), "utf8")).toContain(
      "We agreed on the launch budget.",
    );
    expect(await readFile(path.join(folder, "decisions.md"), "utf8")).toContain(
      "- [1:01] C: “We agreed on the launch budget.”",
    );
    if (process.platform !== "win32") {
      for (const name of [
        scope,
        folder,
        ...(await readdir(folder)).map((file) => path.join(folder, file)),
      ]) {
        expect((await stat(name)).mode & 0o077).toBe(0);
      }
    }
    await expect(call({ kind: "read", meetingId })).resolves.toEqual({
      kind: "transcript",
      turns: save.turns,
    });
  });

  it("isolates the same meeting ID by user, Space and assistant", async () => {
    await call(save);
    for (const field of Object.keys(owner)) {
      await expect(
        call({ kind: "read", meetingId }, { ...owner, [field]: "other" }),
      ).resolves.toEqual({ kind: "missing" });
    }
  });

  it("recovers the last committed set after an interrupted replacement", async () => {
    await call(save);
    const scope = await onlyChild(root);
    const folder = await onlyChild(scope);
    await rename(folder, path.join(scope, `.${path.basename(folder)}.previous`));
    await expect(call({ kind: "read", meetingId })).resolves.toEqual({
      kind: "transcript",
      turns: save.turns,
    });
    expect(await readFile(path.join(folder, "summary.md"), "utf8")).toContain(
      "We agreed on the launch budget.",
    );
  });

  it("uses authorized index order to break ties, ignoring untrusted paths and duplicate documents", async () => {
    await call({ ...save, meetingId: "private" });
    const scope = await onlyChild(root);
    const unauthorized = path.basename(await onlyChild(scope));
    await call(save);
    const preferred = (await readdir(scope)).find((entry) => entry !== unauthorized);
    await call({ ...save, meetingId: "other" });
    index.search.mockResolvedValueOnce([
      `${unauthorized}/transcript.md`,
      `../${unauthorized}/transcript.md`,
      `${preferred}/summary.md`,
      `${preferred}/transcript.md`,
    ]);
    await expect(call({ ...search, meetingIds: ["other", meetingId], limit: 2 })).resolves.toEqual({
      kind: "results",
      hits: [
        { meetingId, ...save.turns[1] },
        { meetingId: "other", ...save.turns[1] },
      ],
    });
  });

  it("finds a bounded, timestamped excerpt around the strongest match without an index", async () => {
    const long = {
      speaker: "C",
      startMs: 3489,
      text: `${"detail ".repeat(200)}Launch budget confirmed.`,
    };
    await call({ ...save, turns: [save.turns[0]!, long] });
    index.search.mockRejectedValueOnce(new DOMException("Unavailable", "AbortError"));
    const result = await call(search);
    expect(result).toEqual({
      kind: "results",
      hits: [{ ...long, meetingId, text: expect.stringContaining("Launch budget confirmed.") }],
    });
    if (result.kind === "results") expect(result.hits[0]!.text.length).toBeLessThan(610);
  });

  it("uses semantic matches as pointers, citing only the original speaker and words", async () => {
    await call(save);
    const folder = await onlyChild(await onlyChild(root));
    index.semanticSearch.mockResolvedValueOnce([
      {
        file: `${path.basename(folder)}/transcript.md`,
        snippet: "- [1:01] **Someone else:** a stale claim",
      },
    ]);
    await expect(call({ ...search, query: "expense forecast" })).resolves.toEqual({
      kind: "results",
      hits: [{ meetingId, ...save.turns[1] }],
    });
  });

  it("removes every local file and ignores stale index results after deletion", async () => {
    await call(save);
    const scope = await onlyChild(root);
    const folder = await onlyChild(scope);
    await mkdir(path.join(scope, ".meeting-index"));
    await writeFile(path.join(scope, ".meeting-index", "old.sqlite"), "old transcript");
    index.refresh.mockRejectedValueOnce(new Error("Indexer unavailable"));
    await expect(call({ kind: "delete", meetingId })).resolves.toEqual({ kind: "deleted" });
    expect(await readdir(scope)).toEqual([]);
    index.search.mockResolvedValueOnce([`${path.basename(folder)}/transcript.md`]);
    await expect(call(search)).resolves.toEqual({
      kind: "results",
      hits: [],
    });
    await expect(call({ kind: "read", meetingId })).resolves.toEqual({ kind: "missing" });
  });

  it("refuses to read, replace or remove a linked meeting directory", async () => {
    await call(save);
    const folder = await onlyChild(await onlyChild(root));
    const outside = path.join(root, "outside");
    await rename(folder, outside);
    await symlink(outside, folder, "junction");
    await expect(call({ kind: "read", meetingId })).rejects.toThrow("Invalid meeting directory");
    await expect(call(save)).rejects.toThrow("Invalid meeting directory");
    await expect(call({ kind: "delete", meetingId })).rejects.toThrow("Invalid meeting directory");
    expect(await readFile(path.join(outside, "summary.md"), "utf8")).toContain(
      "We agreed on the launch budget.",
    );
  });
});
