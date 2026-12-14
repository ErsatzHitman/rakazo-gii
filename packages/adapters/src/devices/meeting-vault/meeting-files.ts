import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import { MeetingPlatformSchema, MeetingTurnSchema } from "@rakazo/contracts";
import { meetingPlatformNames } from "@rakazo/core";
import { z } from "zod";
import { HOST_COMPUTER_MAX_BYTES } from "../../computers/host/host-computer-protocol.js";
import type { MeetingVaultRequest } from "../../meetings/meeting-vault-protocol.js";
import { fileHandlePath } from "../../storage/file-handle-path.js";
import { buildMeetingNotes, inline, turnTime } from "./meeting-notes.js";

type Save = Extract<MeetingVaultRequest["operation"], { kind: "save" }>;
const source = z.object({ key: z.string(), turns: MeetingTurnSchema.array().max(100_000) });
const noFollow = constants.O_NOFOLLOW ?? 0;

function hash(...parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function scopeKey({ userId, spaceId, botId }: MeetingVaultRequest) {
  return hash(userId, spaceId, botId);
}

export function meetingKey(scope: string, meetingId: string) {
  return hash(path.basename(scope), meetingId);
}

async function entry(name: string) {
  try {
    return await lstat(name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function directory(name: string) {
  const info = await entry(name);
  if (!info) return false;
  if (!info.isDirectory() || path.relative(name, await realpath(name)) !== "") {
    throw new Error("Invalid meeting directory");
  }
  return true;
}

export async function openScope(root: string, key: string, create: boolean) {
  if (create) await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await entry(root);
  if (!info) return undefined;
  if (!info.isDirectory()) throw new Error("Invalid meeting vault");
  const scope = path.join(await realpath(root), key);
  if (create) await mkdir(scope, { recursive: true, mode: 0o700 });
  return (await directory(scope)) ? scope : undefined;
}

// An indexer walks the whole scope, including meetings other than the one just saved.
export async function checkIndexTree(scope: string) {
  const entries = await readdir(scope, { withFileTypes: true, recursive: true });
  if (entries.some((entry) => !entry.isDirectory() && !entry.isFile())) {
    throw new Error("Cannot index a meeting vault containing links or special files");
  }
}

async function openPrivateFile(name: string, flags: number) {
  const handle = await open(name, flags | noFollow, 0o600);
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size > HOST_COMPUTER_MAX_BYTES ||
      path.relative(name, await fileHandlePath(handle.fd)) !== ""
    ) {
      throw new Error("Invalid meeting file");
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function documents(key: string, save: Save) {
  const platform = MeetingPlatformSchema.safeParse(save.platform);
  const name = platform.success ? meetingPlatformNames[platform.data] : inline(save.platform);
  const header = `${name} · ${save.endedAt}`;
  const { summary, decisions } = buildMeetingNotes(save.turns);
  const lines = save.turns.map(
    ({ startMs, speaker, text }) =>
      `- [${turnTime(startMs)}] **${inline(speaker)}:** ${inline(text)}`,
  );
  return {
    "transcript.md": `# Transcript\n\n${header}\n\n${lines.join("\n")}\n`,
    "summary.md": `# Summary\n\n${header}\n\n${summary}\n`,
    "decisions.md": `# Decisions\n\n${header}\n\n${decisions.map((decision) => `- ${decision}`).join("\n")}\n`,
    "turns.json": JSON.stringify({ key, turns: save.turns }),
  };
}

// A crash between the two renames leaves the previous complete folder. A staged
// folder was never committed (or was deleted), so it must never be restored.
async function recover(scope: string, key: string) {
  const current = path.join(scope, key);
  const previous = path.join(scope, `.${key}.previous`);
  const staged = path.join(scope, `.${key}.staged`);
  let exists = await directory(current);
  if (await directory(previous)) {
    if (exists) await rm(previous, { recursive: true });
    else {
      await rename(previous, current);
      exists = true;
    }
  }
  if (await directory(staged)) await rm(staged, { recursive: true });
  return { current, previous, staged, exists };
}

export async function saveMeeting(scope: string, save: Save, signal: AbortSignal) {
  const key = meetingKey(scope, save.meetingId);
  const { current, staged, previous, exists } = await recover(scope, key);
  await mkdir(staged, { mode: 0o700 });
  try {
    for (const [file, content] of Object.entries(documents(key, save))) {
      signal.throwIfAborted();
      const handle = await openPrivateFile(
        path.join(staged, file),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      );
      try {
        await handle.writeFile(content, { signal });
      } finally {
        await handle.close();
      }
    }
    signal.throwIfAborted();
    if (exists) await rename(current, previous);
    await rename(staged, current);
  } catch (error) {
    await recover(scope, key);
    throw error;
  }
  if (exists) await rm(previous, { recursive: true });
}

export async function deleteMeeting(scope: string, meetingId: string, signal: AbortSignal) {
  const { current, staged, exists } = await recover(scope, meetingKey(scope, meetingId));
  signal.throwIfAborted();
  // A disabled or interrupted indexer can leave bodies in its database. Discard that
  // disposable copy before acknowledging deletion, even after a partial previous delete.
  await rm(path.join(scope, ".meeting-index"), { recursive: true, force: true });
  if (!exists) return false;
  await rename(current, staged);
  await rm(staged, { recursive: true });
  return true;
}

export async function readMeeting(scope: string, meetingId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = meetingKey(scope, meetingId);
  const { current, exists } = await recover(scope, key);
  if (!exists) return undefined;
  const file = path.join(current, "turns.json");
  const info = await entry(file);
  if (!info) return undefined;
  if (!info.isFile()) throw new Error("Invalid meeting source");
  const handle = await openPrivateFile(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const content = await handle.readFile({ encoding: "utf8", signal });
    const result = source.safeParse(JSON.parse(content));
    if (result.success && result.data.key === key) return result.data.turns;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  } finally {
    await handle.close();
  }
  return undefined;
}
