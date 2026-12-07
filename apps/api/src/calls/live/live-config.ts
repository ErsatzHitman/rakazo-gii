import { createHmac } from "node:crypto";
import type { LiveSessionConfig } from "@rakazo/adapter-kit";
import { LIVE_VOICE_TOOLS, liveSessionFacts, liveVoiceInstructions } from "@rakazo/adapters";
import { CALL_CLIENT_NONCE_PREFIX, sliceWellFormed, speechFromBlocks } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { storedMessageBlocks } from "@rakazo/db";
import type { LiveTarget } from "./live-target.js";

/** The key the end-user reference is derived with, itself derived from the encryption key. */
export function liveEndUserKey(encryptionKey: string): string {
  return createHmac("sha256", encryptionKey).update("live-end-user-ref").digest("hex");
}

/**
 * What a provider is told about the member: stable per member, never the id or an email, so
 * the provider can group abuse reports without learning who the member is.
 */
export function liveEndUserRef(key: string, userId: string): string {
  return createHmac("sha256", key).update(userId).digest("base64url");
}

export interface LiveConfigFacts {
  botName: string;
  language?: string;
  /** The member's local date and time, written once for the call. */
  localTime: string;
  resumed: boolean;
  recap?: string;
}

/**
 * Everything the provider is told, built only from server data. The instructions are static for
 * the provider's delegation kind, so they cache; what varies per call travels in `sessionFacts`.
 */
export function buildLiveSessionConfig(
  target: Pick<LiveTarget, "model" | "voiceId" | "descriptor" | "limits">,
  facts: LiveConfigFacts,
): LiveSessionConfig {
  const { capabilities } = target.descriptor;
  return {
    model: target.model,
    voiceId: target.voiceId,
    instructions: liveVoiceInstructions(capabilities.delegation),
    sessionFacts: liveSessionFacts({
      botName: facts.botName,
      ...(facts.language ? { language: facts.language } : {}),
      localTime: facts.localTime,
      ...(facts.resumed ? { resumed: true, ...(facts.recap ? { recap: facts.recap } : {}) } : {}),
    }),
    tools: LIVE_VOICE_TOOLS.filter((tool) => capabilities.stopTool || tool.name !== "stop_work"),
    ...(facts.language ? { language: facts.language } : {}),
    turnTaking: "balanced",
    interruptible: true,
    idleTimeoutSeconds: target.limits.idleTimeoutSeconds,
    maxSessionSeconds: target.limits.maxSessionSeconds,
  };
}

const RECAP_MESSAGES = 6;
const RECAP_LINE_CHARS = 240;

/**
 * What was said in a call that dropped: the member's words in it and the bot's replies since the
 * first of them, newest few, oldest first. Nothing when the call produced no message yet.
 */
export async function loadCallRecap(
  prisma: Pick<PrismaClient, "message">,
  threadId: string,
  callId: string,
): Promise<string | undefined> {
  const said = await prisma.message.findMany({
    where: { threadId, clientNonce: { startsWith: `${CALL_CLIENT_NONCE_PREFIX}${callId}:` } },
    orderBy: { seq: "desc" },
    take: RECAP_MESSAGES,
    select: { id: true, seq: true, role: true, blocks: true },
  });
  const oldest = said.at(-1);
  if (!oldest) return undefined;
  const replies = await prisma.message.findMany({
    where: { threadId, role: "bot", seq: { gt: oldest.seq } },
    orderBy: { seq: "desc" },
    take: RECAP_MESSAGES,
    select: { id: true, seq: true, role: true, blocks: true },
  });
  const lines = [...said, ...replies]
    .sort((a, b) => a.seq - b.seq)
    .slice(-RECAP_MESSAGES)
    .flatMap((message) => {
      const text = speechFromBlocks(storedMessageBlocks(message)).replace(/\s+/g, " ").trim();
      if (!text) return [];
      const spoken =
        text.length > RECAP_LINE_CHARS ? sliceWellFormed(text, RECAP_LINE_CHARS) : text;
      return [`${message.role === "user" ? "Member" : "Bot"}: ${spoken}`];
    });
  return lines.length ? lines.join(" ") : undefined;
}
