import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { count } from "./ratchets/no-client-provider-events.mjs";
import { loadRules, scan } from "./ratchets.mjs";

const client = "apps/web/src/lib/calls/live/session.ts";
const api = "apps/api/src/calls/live/live-orchestrator.ts";
const lines = (text, file = client) => count(text, file).map((hit) => hit.line);

test("counts a provider event name in client code", () => {
  const text = `const a = { type: "session.update" };
const b = "conversation.item.create";
const c = \`response.create\`;
const d = "input_audio_buffer.append";`;
  assert.deepEqual(lines(text), [1, 2, 3, 4]);
});

test("ignores a provider event named in a comment", () => {
  const text = `// The server sends session.update, never the client.
/* response.create
   conversation.item.truncate */
const relay = { type: "mute" };`;
  assert.deepEqual(lines(text), []);
});

test("counts a send on a data channel, however it is named", () => {
  const text = `dataChannel.send(frame);
channel.send(frame);
dc?.send(frame);
const events = pc.createDataChannel("events");
events.send(frame);
socket.send(frame);
relay.send(frame);`;
  assert.deepEqual(lines(text), [1, 2, 3, 5]);
});

test("allows creating a data channel and sending on the relay socket", () => {
  const text = `const events = pc.createDataChannel("events");
events.close();
socket.send(buffer);`;
  assert.deepEqual(lines(text), []);
});

test("counts a bypassing import in the live API folder, across lines", () => {
  const text = `import { answerRunInput } from "../../threads/answers.js";
import type { Other } from "./other.js";
import {
  answerToolQuestion,
  other,
} from "../../threads/questions.js";
export { answerRunInput } from "../../threads/answers.js";
// import { answerRunInput } from "nowhere";`;
  assert.deepEqual(lines(text, api), [1, 3, 7]);
});

test("does not read client rules in the API folder or the import rule in clients", () => {
  assert.deepEqual(lines('const a = "session.update";', api), []);
  assert.deepEqual(lines('import { answerRunInput } from "./a.js";'), []);
});

const rule = (await loadRules()).find(
  (candidate) => candidate.name === "no-client-provider-events",
);
const fixture = mkdtempSync(path.join(tmpdir(), "client-provider-events-"));
after(() => rmSync(fixture, { recursive: true }));

test("checks the live clients and the live API folder, except tests and the delegate router", () => {
  const event = 'const a = "session.update";\n';
  const imported = 'import { answerRunInput } from "../a.js";\n';
  const sources = {
    [client]: event,
    "apps/mobile/lib/calls/live/live-relay.ts": event,
    "apps/mobile/modules/rakazo-voice-stream/ios/VoiceEngine.swift": event,
    "apps/web/src/lib/calls/live/session.test.ts": event,
    "apps/web/src/lib/settings/voice.ts": event,
    [api]: imported,
    "apps/api/src/calls/live/live-delegate-router.ts": imported,
    "apps/api/src/calls/live/live-delegate-router.test.ts": imported,
    "apps/api/src/threads/answers.ts": imported,
  };
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
    writeFileSync(path.join(fixture, file), text);
  }
  const found = scan([rule], Object.keys(sources), fixture).get(rule.name);
  assert.deepEqual(
    [...found.keys()].sort(),
    [
      api,
      client,
      "apps/mobile/lib/calls/live/live-relay.ts",
      "apps/mobile/modules/rakazo-voice-stream/ios/VoiceEngine.swift",
    ].sort(),
  );
});
