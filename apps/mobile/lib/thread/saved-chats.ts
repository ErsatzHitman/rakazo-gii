import { displayIdentityResult, identitySource } from "@rakazo/core";
import { identityLabels } from "@rakazo/i18n/identity-display";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Directory, File, Paths } from "expo-file-system";
import { currentApiBase, selectedSpaceId } from "../api/api";
import type { MobileBot, MobileMe, MobileSnapshot } from "../api/mobile-types";
import {
  currentSessionGeneration,
  loadSessionToken,
  loadVerifiedScope,
  saveVerifiedScope,
} from "../api/session";
import type { VerifiedScope } from "../api/verified-scope";
import { isVerifiedScopeCurrent, verifiedScope, verifiedSpaceId } from "../api/verified-scope";
import { artifactCacheSession } from "../artifacts/artifact-cache-session";
import { cacheFolder } from "../platform/cache-folder";

export type SavedChatsScope = VerifiedScope & { namespace: string };

/** What opens the Chief of Staff's conversation from this device before the server answers. */
export type SavedChief = {
  bot: MobileBot;
  me: Pick<MobileMe, "userId" | "spaceId" | "name">;
};

export const SAVED_CHAT_MESSAGES = 100;
export const SAVED_CHATS = 40;
export const SAVED_CHIEFS = 10;
// Earlier versions kept a multi-bot inbox, which must never show again.
const LEGACY_ROOTS = ["saved-chats-v1", "saved-chats-v2"];
const ROOT = "saved-chats-v3";
export const SAVED_CHAT_MAX_BYTES = 1024 * 1024;
export const SAVED_CHATS_MAX_BYTES = 20 * 1024 * 1024;
const folder = cacheFolder(ROOT);

export function savedChatTarget(target: { botId?: string }): string {
  return `bot:${target.botId}`;
}

function spaceFile(scope: SavedChatsScope, name: string): File {
  clearLegacySavedChats();
  const root = new Directory(
    Paths.cache,
    ROOT,
    scope.namespace,
    encodeURIComponent(scope.apiBase),
    `user-${encodeURIComponent(scope.userId)}`,
    `space-${encodeURIComponent(scope.spaceId)}`,
  );
  if (!root.exists) root.create({ intermediates: true, idempotent: true });
  return new File(root, `${encodeURIComponent(name)}.json`);
}

function scopeKey(scope: SavedChatsScope, name: string): string {
  return JSON.stringify([scope.namespace, scope.apiBase, scope.userId, scope.spaceId, name]);
}

function readJson(file: File, key: string): Record<string, unknown> | null {
  if (!file.exists || file.size > SAVED_CHAT_MAX_BYTES) return null;
  const data = JSON.parse(file.textSync());
  return data && typeof data === "object" && data.key === key ? data : null;
}

function isRows(value: unknown): value is Array<{ id: string }> {
  return (
    Array.isArray(value) &&
    value.every((row) => row && typeof row === "object" && typeof row.id === "string")
  );
}

export function readSavedChief(scope: SavedChatsScope): SavedChief | null {
  if (!isVerifiedScopeCurrent(scope)) return null;
  try {
    const data = readJson(spaceFile(scope, "chief"), scopeKey(scope, "chief"));
    const chief = data?.chief as SavedChief | undefined;
    const me = chief?.me;
    if (
      typeof chief?.bot?.id !== "string" ||
      me?.userId !== scope.userId ||
      typeof me.spaceId !== "string" ||
      typeof me.name !== "string"
    )
      return null;
    return chief;
  } catch {
    return null;
  }
}

export function writeSavedChief(scope: SavedChatsScope, bot: MobileBot, me: MobileMe): void {
  try {
    const chief: SavedChief = {
      bot: pickSavedBot(bot),
      me: { userId: me.userId, spaceId: me.spaceId, name: me.name },
    };
    if (!isVerifiedScopeCurrent(scope) || me.userId !== scope.userId) return;
    writeSavedFile(scope, "chief", { key: scopeKey(scope, "chief"), chief });
  } catch {}
}

function pickSavedBot({
  id,
  name,
  color,
  preview,
  unread,
  snoozedUntil,
  pinned,
  spaceId,
  status,
  notifyOnFinish,
  threadId,
  updatedAt,
}: MobileBot): MobileBot {
  return {
    id,
    name,
    color,
    preview,
    unread,
    snoozedUntil,
    pinned,
    spaceId,
    status,
    notifyOnFinish,
    threadId,
    updatedAt,
  } as MobileBot;
}

/** Each Space's scope the last read found, so a chat opened later can show its copy at once. */
const knownScopes = new Map<string, SavedChatsScope>();

/** The saved-chat scope of the selected Space, when one was read in this session already. */
export function currentSavedChatsScope(): SavedChatsScope | null {
  const scope = knownScopes.get(selectedSpaceId() ?? "");
  return scope && isVerifiedScopeCurrent(scope) ? scope : null;
}

export async function savedChatsScope(): Promise<SavedChatsScope | null> {
  clearLegacySavedChats();
  const generation = currentSessionGeneration();
  const apiBase = currentApiBase();
  const selectionId = selectedSpaceId();
  const verified = await loadVerifiedScope();
  const spaceId = verifiedSpaceId(selectionId, verified);
  if (!verified || verified.apiBase !== apiBase || !spaceId) return null;
  const scope = await withSessionNamespace({
    apiBase,
    userId: verified.userId,
    spaceId,
    sessionGeneration: generation,
    selectionId,
  });
  if (scope) knownScopes.set(selectionId ?? "", scope);
  return scope;
}

async function withSessionNamespace(scope: VerifiedScope): Promise<SavedChatsScope | null> {
  try {
    const namespace = await artifactCacheSession(await loadSessionToken());
    return isVerifiedScopeCurrent(scope) ? { ...scope, namespace } : null;
  } catch {
    return null;
  }
}

export async function liveSavedChatsScope(): Promise<SavedChatsScope | null> {
  const saved = await savedChatsScope();
  if (saved) return saved;
  const verified = await bestEffort("read the verified account scope", verifiedScope());
  return verified ? withSessionNamespace(verified) : null;
}

export async function loadSavedChief(): Promise<SavedChief | null> {
  const scope = await savedChatsScope();
  return scope ? readSavedChief(scope) : null;
}

export function saveChief(verifiedLoad: VerifiedScope, bot: MobileBot, me: MobileMe): void {
  if (!isVerifiedScopeCurrent(verifiedLoad) || verifiedLoad.userId !== me.userId) return;
  const { sessionGeneration, ...verified } = verifiedLoad;
  void saveVerifiedScope(sessionGeneration, verified);
  void withSessionNamespace(verifiedLoad).then((scope) => {
    if (scope) writeSavedChief(scope, bot, me);
  });
}

export function savedThreadSnapshot(snapshot: MobileSnapshot): MobileSnapshot {
  snapshot = identitySource(snapshot);
  const { cursor: _cursor, activeRuns: _activeRuns, computer: _computer, ...rest } = snapshot;
  return {
    ...rest,
    messages: snapshot.messages.slice(-SAVED_CHAT_MESSAGES).map((message) => ({
      ...message,
      blocks: message.blocks.map((block) => {
        if (block.kind !== "ask" || block.input !== "secret") return block;
        // Offline cards cannot submit credentials. Keep their visible prompt and status,
        // but never persist hidden credential configuration or protected answers.
        const { credential: _credential, answer: _answer, detail: _detail, ...saved } = block;
        return saved;
      }),
    })),
    olderCursor: null,
    run: null,
  };
}

export function readSavedThread(scope: SavedChatsScope, target: string): MobileSnapshot | null {
  if (!isVerifiedScopeCurrent(scope)) return null;
  try {
    const data = readJson(spaceFile(scope, target), scopeKey(scope, target));
    const snapshot = data?.snapshot as MobileSnapshot | undefined;
    if (
      !snapshot ||
      savedChatTarget(snapshot) !== target ||
      typeof snapshot.threadId !== "string" ||
      !isRows(snapshot.messages) ||
      !snapshot.messages.every(
        (message) => typeof message.role === "string" && Array.isArray(message.blocks),
      )
    )
      return null;
    return displayIdentityResult(
      ["threads", "get"],
      savedThreadSnapshot(snapshot),
      identityLabels(),
    ) as MobileSnapshot;
  } catch {
    return null;
  }
}

function writeSavedFile(
  scope: SavedChatsScope,
  target: string,
  data: Record<string, unknown>,
): void {
  if (!isVerifiedScopeCurrent(scope)) return;
  const text = JSON.stringify(data);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > SAVED_CHAT_MAX_BYTES) return;
  const isChief = (name: string) => name === "chief.json";
  // A Chief of Staff record makes room among its own and a chat among chats; only chats give way to bytes.
  folder.write(spaceFile(scope, target), text, {
    totalBytes: SAVED_CHATS_MAX_BYTES,
    evictable: (name) => !isChief(name),
    counts: [
      { matches: isChief, max: SAVED_CHIEFS },
      { matches: (name) => !isChief(name), max: SAVED_CHATS },
    ],
  });
}

export function writeSavedThread(
  scope: SavedChatsScope,
  target: string,
  snapshot: MobileSnapshot,
): void {
  if (!isVerifiedScopeCurrent(scope) || savedChatTarget(snapshot) !== target) return;
  try {
    writeSavedFile(scope, target, {
      key: scopeKey(scope, target),
      snapshot: savedThreadSnapshot(snapshot),
    });
  } catch {}
}

export function clearSavedChats(): void {
  clearLegacySavedChats();
  try {
    folder.clear();
  } catch {}
}

function clearLegacySavedChats(): void {
  for (const name of LEGACY_ROOTS) {
    try {
      const root = new Directory(Paths.cache, name);
      if (root.exists) root.delete();
    } catch {}
  }
}
