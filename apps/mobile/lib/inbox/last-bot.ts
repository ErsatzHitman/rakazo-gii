import { bestEffort } from "@rakazo/logging/best-effort";
import * as SecureStore from "expo-secure-store";
import { captureApiRequestContext, currentApiBase, fetchMobileJson } from "../api/api";
import { currentSessionGeneration } from "../api/session";

/** Read by the iOS shortcuts, widgets and watch app, so the key and record shape are shared. */
const LAST_BOT_KEY = "rakazo.last_bot_id";
const LAST_BOT_SPACE_KEY = "rakazo.last_bot_space_id";
let writes: Promise<unknown> = Promise.resolve();

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const next = writes.then(task, task);
  writes = next;
  return next;
}

/** Verify the owner with the bearer we will use, including after a cold start or token rotation. */
async function currentOwner() {
  const context = await captureApiRequestContext(null);
  if (!context.headers.authorization) return null;
  const { response, body, invalidJson } = await fetchMobileJson<{ user?: { id?: string } }>(
    `${context.apiBase}/api/auth/get-session`,
    { headers: { ...context.headers, origin: "rakazo://" } },
    {},
  );
  if (
    !response.ok ||
    invalidJson ||
    typeof body?.user?.id !== "string" ||
    !body.user.id.trim() ||
    context.sessionGeneration !== currentSessionGeneration() ||
    context.apiBase !== currentApiBase()
  )
    return null;
  return { apiBase: context.apiBase, userId: body.user.id };
}

/** The bot, Space, and owner form one record; a partial or late write cannot change its owner. */
export async function saveLastBotId(botId: string, spaceId: string | null) {
  if (!botId.trim()) return;
  const generation = currentSessionGeneration();
  return enqueueWrite(async () => {
    if (generation !== currentSessionGeneration()) return;
    const owner = await currentOwner();
    if (!owner || generation !== currentSessionGeneration()) return;
    await SecureStore.setItemAsync(LAST_BOT_KEY, JSON.stringify({ ...owner, botId, spaceId }));
  });
}

/** Cleanup is optional: ownership checks protect readers even if deleting the record stalls. */
export async function clearLastBot() {
  return enqueueWrite(async () => {
    await bestEffort("clear the saved bot", SecureStore.deleteItemAsync(LAST_BOT_KEY));
    await bestEffort("clear the saved bot space", SecureStore.deleteItemAsync(LAST_BOT_SPACE_KEY));
  });
}
