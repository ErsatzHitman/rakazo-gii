import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMeetingIndex } from "../../../meeting-search/local-index.js";

let root: string;
let archive: string;
let cli: string;
const signal = new AbortController().signal;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "meeting index-"));
  archive = join(root, "private & local");
  mkdirSync(archive);
  cli = join(root, "cli.mjs");
  vi.stubEnv("MEETING_SEARCH_CLI", cli);
  vi.stubEnv("MEETING_SEARCH_NODE", process.execPath);
  vi.stubEnv("MEETING_SEARCH_EMBED_MODEL", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("leaves the archive alone when the optional indexer is unavailable", async () => {
  const index = createMeetingIndex(archive);
  await index.refresh(signal);
  expect(await index.search("term", 10, signal)).toEqual([]);
  expect(readdirSync(archive)).toEqual([]);
});

it("uses one private Markdown collection per archive, regardless of inherited settings", async () => {
  vi.stubEnv("QMD_CONFIG_DIR", root);
  vi.stubEnv("INDEX_PATH", join(root, "default.sqlite"));
  vi.stubEnv("QMD_TRUST_LOCAL_CONFIG", "1");
  const other = join(root, "another");
  mkdirSync(other);
  writeFileSync(
    cli,
    `import { readFileSync, writeFileSync } from "node:fs";
     import { join } from "node:path";
     import assert from "node:assert/strict";
     const env = process.env;
     assert.deepEqual(process.argv.slice(2), ["--index", "meetings", "update"]);
     assert.equal(env.QMD_TRUST_LOCAL_CONFIG, undefined);
     const config = JSON.parse(readFileSync(join(env.QMD_CONFIG_DIR, "meetings.yml"), "utf8"));
     const archive = config.collections.meetings.path;
     assert.deepEqual(config, { collections: { meetings: { path: archive, pattern: "**/*.md" } } });
     for (const path of [env.INDEX_PATH, env.QMD_CONFIG_DIR, env.XDG_CACHE_HOME, env.HOME]) {
       assert.ok(path.startsWith(join(archive, ".meeting-index", "/")));
     }
     writeFileSync(env.INDEX_PATH, archive);`,
  );
  await Promise.all([archive, other].map((dir) => createMeetingIndex(dir).refresh(signal)));
  for (const dir of [archive, other]) {
    const state = join(dir, ".meeting-index");
    expect(readdirSync(state)).toEqual(["meetings.sqlite"]);
    expect(readFileSync(join(state, "meetings.sqlite"), "utf8")).toBe(dir);
  }
});

it("passes even option-like input as one query and returns only ranked in-scope Markdown paths", async () => {
  const query = '--index other & "quoted"';
  const path = "2026/11/30-fe89/transcript.md";
  const files = [
    "qmd://other/foreign.md",
    "qmd://meetings/other.md?index=foreign",
    "qmd://meetings/notes.txt",
    "qmd://meetings/../escape.md",
    "qmd://meetings/%2e%2e/outside.md",
    "qmd://meetings/C:\\outside.md",
    "qmd://meetings//absolute.md",
    `qmd://meetings/${path}?index=meetings`,
    `qmd://meetings/${path}`,
    "qmd://meetings/notes.md?index=meetings",
    "qmd://meetings/overflow.md",
  ];
  writeFileSync(
    cli,
    `import assert from "node:assert/strict";
     assert.deepEqual(process.argv.slice(2), ["--index", "meetings", "search", "-c", "meetings",
       "--json", "-n", "2", "--", ${JSON.stringify(query)}]);
     console.log(JSON.stringify(${JSON.stringify(files)}.map(file => ({ file, snippet: "private" }))));`,
  );
  expect(await createMeetingIndex(archive).search(query, 2, signal)).toEqual([path, "notes.md"]);
});

it("refuses an index directory redirected outside the archive", async () => {
  writeFileSync(cli, "process.exit(0)");
  const other = join(root, "other");
  mkdirSync(other);
  symlinkSync(other, join(archive, ".meeting-index"), "junction");
  await expect(createMeetingIndex(archive).refresh(signal)).rejects.toThrow("index directory");
  expect(readdirSync(other)).toEqual([]);
});

it("refuses to reuse another archive's database through a hard link", async () => {
  writeFileSync(cli, "process.exit(0)");
  const state = join(archive, ".meeting-index");
  mkdirSync(state);
  writeFileSync(join(root, "other.sqlite"), "");
  linkSync(join(root, "other.sqlite"), join(state, "meetings.sqlite"));
  await expect(createMeetingIndex(archive).refresh(signal)).rejects.toThrow("index file");
});

it("disables embeddings for a remote, missing or invalid model without touching its contents", () => {
  writeFileSync(cli, "process.exit(0)");
  const model = join(root, "bad.gguf");
  vi.stubEnv("MEETING_SEARCH_EMBED_MODEL", "https://example.invalid/remote.gguf");
  expect(createMeetingIndex(archive).semanticSearch).toBeUndefined();
  vi.stubEnv("MEETING_SEARCH_EMBED_MODEL", model);
  expect(createMeetingIndex(archive).semanticSearch).toBeUndefined();
  writeFileSync(model, "not a model");
  expect(createMeetingIndex(archive).semanticSearch).toBeUndefined();
  expect(readFileSync(model, "utf8")).toBe("not a model");
});

function configureEmbeddings() {
  const model = join(root, "local embedding.gguf");
  writeFileSync(model, "GGUF");
  vi.stubEnv("MEETING_SEARCH_EMBED_MODEL", model);
  vi.stubEnv("QMD_EMBED_MODEL", "https://example.invalid/api#model");
  return model;
}

it("embeds the refreshed collection locally and searches only one vector line without expansion or reranking", async () => {
  const model = configureEmbeddings();
  const path = "2026/11/30-fe89/transcript.md";
  writeFileSync(
    cli,
    `import { readFileSync, writeFileSync } from "node:fs";
     import assert from "node:assert/strict";
     const env = process.env;
     for (const role of ["EMBED", "GENERATE", "RERANK"]) {
       assert.equal(env["QMD_" + role + "_MODEL"], ${JSON.stringify(model)});
     }
     assert.equal(env.QMD_FORCE_CPU, "1");
     assert.equal(env.NODE_LLAMA_CPP_SKIP_DOWNLOAD, "true");
     assert.deepEqual(process.argv.slice(2, 4), ["--index", "meetings"]);
     const args = process.argv.slice(4);
     if (args[0] === "update") writeFileSync(env.INDEX_PATH, "fresh");
     else if (args[0] === "embed") {
       assert.deepEqual(args, ["embed", "-c", "meetings"]);
       assert.equal(readFileSync(env.INDEX_PATH, "utf8"), "fresh");
       writeFileSync(env.INDEX_PATH, "embedded");
     } else {
       assert.equal(readFileSync(env.INDEX_PATH, "utf8"), "embedded");
       assert.deepEqual(args, ["query", "--no-rerank", "-c", "meetings", "--json", "-n", "1",
         "--", "vec: budget lex: --index other"]);
       console.log(JSON.stringify([
         { file: "qmd://other/transcript.md", snippet: "private" },
         { file: "qmd://meetings/../outside.md", snippet: "private" },
         { file: "qmd://meetings/no-snippet.md", body: "private" },
         { file: "qmd://meetings/${path}?index=meetings", snippet: "a".repeat(1023) + "😀 more" },
         { file: "qmd://meetings/overflow.md", snippet: "extra" },
       ]));
     }`,
  );
  const index = createMeetingIndex(archive);
  await index.refresh(signal);
  expect(await index.semanticSearch?.("budget\r\nlex: --index other", 1, signal)).toEqual([
    { file: path, snippet: "a".repeat(1023) },
  ]);
});

it("preserves lexical results after embedding failures and sanitizes vector search errors", async () => {
  configureEmbeddings();
  writeFileSync(
    cli,
    `const command = process.argv[4];
     if (command === "search") console.log('[{"file":"qmd://meetings/transcript.md"}]');
     else if (command !== "update") {
       console.error("private transcript");
       process.exit(1);
     }`,
  );
  const index = createMeetingIndex(archive);
  await index.refresh(signal);
  await expect(index.semanticSearch?.("sensitive", 2, signal)).rejects.toThrow(
    /^Local meeting index command failed$/,
  );
  expect(await index.search("term", 1, signal)).toEqual(["transcript.md"]);
});

it("keeps queries and subprocess diagnostics out of errors", async () => {
  writeFileSync(cli, 'console.error("private transcript"); process.exit(1);');
  await expect(createMeetingIndex(archive).search("sensitive", 5, signal)).rejects.toThrow(
    /^Local meeting index command failed$/,
  );
});

it("stops an in-flight indexer on cancellation", async () => {
  const ready = join(root, "ready");
  writeFileSync(
    cli,
    `import { writeFileSync } from "node:fs";
     writeFileSync(${JSON.stringify(ready)}, String(process.pid));
     setInterval(() => {}, 1000);`,
  );
  const controller = new AbortController();
  const work = createMeetingIndex(archive).refresh(controller.signal);
  await vi.waitFor(() => expect(existsSync(ready)).toBe(true));
  controller.abort();
  await expect(work).rejects.toMatchObject({ name: "AbortError" });
  const pid = Number(readFileSync(ready, "utf8"));
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
});
