import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { count } from "./ratchets/no-provider-credentials-in-clients.mjs";
import { loadRules, scan } from "./ratchets.mjs";

const lines = (text) => count(text).map((hit) => hit.line);

test("counts a provider key, secret or token in client code", () => {
  const text = `const body = { client_secret: token };
const key = settings.apiKey;
const header = { Authorization: "Bearer sk-fake-key" };
const other = process.env.DEPLOYMENT_VOICE;
const ephemeralToken = await mint();
const pair = { api_key: value, "api-key": value };`;
  assert.deepEqual(lines(text), [1, 2, 3, 4, 5, 6, 6]);
});

test("ignores comments but keeps strings", () => {
  const text = `// The apiKey never reaches the client.
/* client_secret
   stays on the server */
const url = "https://example.test/path"; // ephemeral note
const label = "the apiKey field";`;
  assert.deepEqual(lines(text), [5]);
});

test("counts Kotlin and Swift the same way", () => {
  const text = `val key = BuildConfig.apiKey // not here
/* nested /* clientSecret */ still a comment */
let secret = ephemeralKey`;
  assert.deepEqual(lines(text), [1, 3]);
});

test("ignores words that only contain a credential name", () => {
  const text = `const apikeys = 1;
const monkey = "sk-";
const authorization = "Bearer token";
const cleared = ephemeral;`;
  assert.deepEqual(lines(text), [4]);
});

const rule = (await loadRules()).find(
  (candidate) => candidate.name === "no-provider-credentials-in-clients",
);
const fixture = mkdtempSync(path.join(tmpdir(), "provider-credentials-"));
after(() => rmSync(fixture, { recursive: true }));

test("checks the live voice client folders, and not tests, model discovery or other code", () => {
  const hit = "const key = apiKey;\n";
  const sources = {
    "apps/web/src/lib/calls/live/session.ts": hit,
    "apps/web/src/components/call/orb/Orb.tsx": hit,
    "apps/mobile/lib/calls/live/live-driver.ts": hit,
    "apps/mobile/modules/rakazo-voice-stream/android/src/main/java/com/rakazo/voicestream/A.kt":
      hit,
    "apps/mobile/modules/rakazo-voice-stream/ios/VoiceEngine.swift": hit,
    "packages/chat-ui/src/call/card.tsx": hit,
    "apps/web/src/lib/calls/live/session.test.ts": hit,
    "packages/chat-ui/src/use-compatible-model-discovery.ts": hit,
    "apps/web/src/lib/settings/voice.ts": hit,
    "apps/api/src/calls/live/live-config.ts": hit,
  };
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
    writeFileSync(path.join(fixture, file), text);
  }
  const found = scan([rule], Object.keys(sources), fixture).get(rule.name);
  assert.deepEqual(
    [...found.keys()].sort(),
    [
      "apps/mobile/lib/calls/live/live-driver.ts",
      "apps/mobile/modules/rakazo-voice-stream/android/src/main/java/com/rakazo/voicestream/A.kt",
      "apps/mobile/modules/rakazo-voice-stream/ios/VoiceEngine.swift",
      "apps/web/src/components/call/orb/Orb.tsx",
      "apps/web/src/lib/calls/live/session.ts",
      "packages/chat-ui/src/call/card.tsx",
    ].sort(),
  );
});
