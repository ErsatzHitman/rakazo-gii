import { newClientId } from "../primitives/client-id.js";

/**
 * clientNonce prefix for messages a client sends from a live voice call. The
 * nonce is the only channel that carries the call's identity: the server reads
 * it to answer in spoken sentences, and clients group one call's exchange into
 * a single transcript card.
 */
export const CALL_CLIENT_NONCE_PREFIX = "call:";

/** A caller-chosen suffix is kept as is when it fits this; room for `d-` and a 64 character task id. */
const NONCE_SUFFIX = /^[A-Za-z0-9_-]{1,66}$/;

/**
 * A 32 character hex digest of `text`, computed in plain TypeScript so web, mobile and the server
 * agree on it. It names things (a nonce suffix, a ledger key); it is not a security boundary.
 */
export function textDigest(text: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1, h2, h3, h4].map((word) => (word >>> 0).toString(16).padStart(8, "0")).join("");
}

/**
 * `suffix` makes the nonce deterministic, so a retried send lands on the message it already
 * made. One that is not plain id characters is hashed, so a ":" never reaches the nonce.
 */
export function callClientNonce(callId: string, suffix?: string): string {
  if (callId.includes(":")) throw new Error(`callId must not contain ":": ${callId}`);
  const unique =
    suffix === undefined ? newClientId() : NONCE_SUFFIX.test(suffix) ? suffix : textDigest(suffix);
  return `${CALL_CLIENT_NONCE_PREFIX}${callId}:${unique}`;
}

export function isCallClientNonce(clientNonce: string | null | undefined): boolean {
  return Boolean(clientNonce?.startsWith(CALL_CLIENT_NONCE_PREFIX));
}

export function callIdFromClientNonce(clientNonce: string | null | undefined): string | undefined {
  if (!clientNonce || !isCallClientNonce(clientNonce)) return undefined;
  const rest = clientNonce.slice(CALL_CLIENT_NONCE_PREFIX.length);
  const suffixAt = rest.lastIndexOf(":");
  return suffixAt === -1 ? undefined : rest.slice(0, suffixAt) || undefined;
}
