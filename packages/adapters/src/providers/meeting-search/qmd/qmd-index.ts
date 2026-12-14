import { execFile } from "node:child_process";
import { closeSync, lstatSync, openSync, readSync } from "node:fs";
import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { deadlineSignal, sliceWellFormed } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { MeetingIndex } from "../../../meeting-search/local-index.js";

const run = promisify(execFile);
const name = "meetings";

// Older QMD versions delete files that fail their GGUF magic check. Never hand
// them an invalid operator file, or let an unreadable model disable BM25.
function localModel(path?: string) {
  if (!path || !/\.gguf$/i.test(path)) return;
  try {
    if (!lstatSync(path).isFile()) return;
    const fd = openSync(path, "r");
    try {
      const magic = Buffer.alloc(4);
      readSync(fd, magic, 0, magic.length, 0);
      if (magic.toString() === "GGUF") return path;
    } finally {
      closeSync(fd);
    }
  } catch {
    return;
  }
}

async function checkIndexFile(path: string) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.nlink !== 1) throw new Error("Invalid meeting index file");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function checkDatabase(path: string) {
  await Promise.all(
    ["", "-shm", "-wal", "-journal"].map((suffix) => checkIndexFile(path + suffix)),
  );
}

function matchingDocuments(stdout: string, limit: number, semantic: boolean) {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    throw new Error("Invalid meeting search response");
  }
  if (!Array.isArray(rows)) throw new Error("Invalid meeting search response");
  const documents = new Map<string, string>();
  const prefix = `qmd://${name}/`;
  const suffix = `?index=${name}`;
  for (const row of rows) {
    const file: unknown = row?.file;
    if (typeof file !== "string" || !file.startsWith(prefix)) continue;
    const path = file.slice(prefix.length, file.endsWith(suffix) ? -suffix.length : undefined);
    if (!path.endsWith(".md") || /[\\:%?#\p{Cc}]/u.test(path)) continue;
    if (path.split("/").some((segment) => !segment || segment.startsWith("."))) continue;
    if (documents.has(path)) continue;
    const snippet =
      semantic && typeof row.snippet === "string" ? sliceWellFormed(row.snippet, 1024) : "";
    if (semantic && !snippet.trim()) continue;
    documents.set(path, snippet);
    if (documents.size === limit) break;
  }
  return documents;
}

export function createQmdIndex(
  directory: string,
  node: string,
  cli: string,
  modelPath?: string,
): MeetingIndex {
  const state = join(directory, ".meeting-index");
  const database = join(state, `${name}.sqlite`);
  const model = localModel(modelPath);

  async function invoke(args: string[], signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    if (!(await lstat(directory)).isDirectory()) throw new Error("Invalid meeting archive");
    await mkdir(state, { recursive: true, mode: 0o700 });
    if (!(await lstat(state)).isDirectory()) throw new Error("Invalid meeting index directory");
    await checkDatabase(database);
    if (args[0] === "embed") {
      const lock = join(state, ".qmd-embed.lock");
      await checkIndexFile(lock);
      await checkDatabase(`${lock}.sqlite`);
    }

    // An inherited or archive-supplied configuration can run update hooks. Use a fresh
    // one-collection config and an explicit --index to disable project config discovery.
    const home = await mkdtemp(join(state, "run-"));
    try {
      const config = { collections: { [name]: { path: directory, pattern: "**/*.md" } } };
      await writeFile(join(home, `${name}.yml`), JSON.stringify(config), { mode: 0o600, signal });
      signal.throwIfAborted();
      // Run the installed dist/cli/qmd.js directly: bin/qmd spawns another process via PATH.
      const { stdout } = await run(node, [cli, "--index", name, ...args], {
        cwd: home,
        env: {
          SystemRoot: process.env.SystemRoot,
          ELECTRON_RUN_AS_NODE: "1",
          HOME: home,
          USERPROFILE: home,
          APPDATA: home,
          LOCALAPPDATA: home,
          TMPDIR: home,
          TMP: home,
          TEMP: home,
          XDG_CONFIG_HOME: home,
          XDG_CACHE_HOME: home,
          QMD_CONFIG_DIR: home,
          INDEX_PATH: database,
          PATH: "",
          ...(model && {
            // Override even the unused roles: none may resolve to a hosted default.
            QMD_EMBED_MODEL: model,
            QMD_GENERATE_MODEL: model,
            QMD_RERANK_MODEL: model,
            // QMD's CPU path requires packaged binaries and forbids source downloads.
            QMD_FORCE_CPU: "1",
            NODE_LLAMA_CPP_SKIP_DOWNLOAD: "true",
            GGML_METAL_NO_RESIDENCY: "1",
          }),
        },
        signal,
        killSignal: "SIGKILL",
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      });
      return stdout;
    } catch {
      signal.throwIfAborted();
      // execFile errors include the query, stdout, and stderr, which can contain transcripts.
      throw new Error("Local meeting index command failed");
    } finally {
      // Windows can hold the working directory briefly after an aborted execFile.
      await rm(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 25 });
    }
  }

  async function find(query: string, limit: number, signal: AbortSignal, semantic: boolean) {
    if (!query.trim() || query.includes("\0") || !Number.isSafeInteger(limit) || limit < 1)
      return new Map<string, string>();
    // `vsearch` always loads a second model for query expansion. A single typed
    // vector line with reranking off uses only the configured embedding model.
    const args = semantic ? ["query", "--no-rerank"] : ["search"];
    const text = semantic ? `vec: ${query.trim().replace(/\s+/gu, " ")}` : query;
    const stdout = await invoke(
      [...args, "-c", name, "--json", "-n", String(limit), "--", text],
      deadlineSignal(semantic ? 30_000 : 10_000, signal),
    );
    return matchingDocuments(stdout, limit, semantic);
  }

  const index: MeetingIndex = {
    async refresh(signal) {
      await invoke(["update"], deadlineSignal(60_000, signal));
      if (model) {
        await bestEffort(
          "local meeting embeddings",
          invoke(["embed", "-c", name], deadlineSignal(120_000, signal)),
        );
        signal.throwIfAborted();
      }
    },
    async search(query, limit, signal) {
      return [...(await find(query, limit, signal, false)).keys()];
    },
  };
  if (model) {
    index.semanticSearch = async (query, limit, signal) => {
      const documents = await find(query, limit, signal, true);
      return Array.from(documents, ([file, snippet]) => ({ file, snippet }));
    };
  }
  return index;
}
