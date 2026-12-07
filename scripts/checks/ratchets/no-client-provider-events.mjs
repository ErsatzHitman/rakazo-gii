import {
  LIVE_CLIENT_FILES,
  matchesOutsideComments,
  withoutComments,
} from "./no-provider-credentials-in-clients.mjs";

export const message =
  "Live voice clients never speak the provider's protocol. The server builds neutral events from the provider's and sends audio and controls over the Rakazo relay: render those, and ask the API to act. In apps/api/src/calls/live, only live-delegate-router.ts may answer a thread's question or a run's input, because it applies the voice rules (never an approval or a secret) first.";

export const include = [
  ...LIVE_CLIENT_FILES.map((glob) => `${glob}/*.{ts,tsx,kt,swift}`),
  "apps/api/src/calls/live/**/*.ts",
];

export const exclude = [
  "**/*.{test,spec}.*",
  "**/*{.,-}test-support.*",
  "apps/api/src/calls/live/live-delegate-router.ts",
];

const API_FOLDER = "apps/api/src/calls/live/";

const PROVIDER_EVENT =
  /\b(?:session\.update|conversation\.item\.|response\.create|input_audio_buffer\.)/g;
// The names a data channel carries, and any variable that a createDataChannel call is assigned to.
const CHANNEL_SEND = /\b(?:\w*data[_-]?channel\w*|channel|dc)\??\.send\s*\(/gi;
const CHANNEL_ASSIGNED =
  /\b(?:const|let|var|val)\s+(\w+)\s*(?::[^=]+)?=\s*[\w.]*\.?createDataChannel\s*\(/g;
const BYPASSING_IMPORT =
  /\bimport\s+(?:type\s+)?\{[^}]*\b(?:answerToolQuestion|answerRunInput)\b[^}]*\}\s*from|\bexport\s*\{[^}]*\b(?:answerToolQuestion|answerRunInput)\b[^}]*\}\s*from/g;

export function count(text, file) {
  if (file.startsWith(API_FOLDER)) {
    return matchesOutsideComments(text, BYPASSING_IMPORT);
  }
  const hits = [
    ...matchesOutsideComments(text, PROVIDER_EVENT),
    ...matchesOutsideComments(text, CHANNEL_SEND),
  ];
  const code = withoutComments(text);
  for (const [, name] of code.matchAll(CHANNEL_ASSIGNED)) {
    hits.push(...matchesOutsideComments(text, new RegExp(`\\b${name}\\??\\.send\\s*\\(`, "g")));
  }
  return hits.sort((a, b) => a.line - b.line);
}
