import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutComments } from "./ratchets/no-provider-credentials-in-clients.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const toolDefinition = "packages/adapters/src/voice/live/live-voice.tool-definition.ts";
const providersDir = "packages/adapters/src/providers/voice";

/** The `name: "..."` literals a tool definition file declares. */
function toolNames(source) {
  return [...withoutComments(source).matchAll(/\bname\s*:\s*["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1],
  );
}

/** The expression after each `tools:` property or `tools =` binding, up to where it ends. */
function toolsDeclarations(source) {
  const code = withoutComments(source);
  const found = [];
  for (const match of code.matchAll(/\btools\s*(:|=)(?!=)/g)) {
    let depth = 0;
    let end = match.index + match[0].length;
    for (; end < code.length; end += 1) {
      const char = code[end];
      if ("([{".includes(char)) depth += 1;
      else if (")]}".includes(char)) {
        if (depth === 0) break;
        depth -= 1;
      } else if ((char === "," || char === ";") && depth === 0) break;
    }
    found.push(code.slice(match.index + match[0].length, end).trim());
  }
  return found;
}

/** A declaration is fine when it hands on what the session config provides, or declares none. */
function providesNoTools(expression) {
  const isType = /^readonly\b|^Array\s*</.test(expression) || /^[\w.<>]+\[\]$/.test(expression);
  return isType || expression === "[]" || /\bconfig\.tools\b/.test(expression);
}

test("the live voice tool definitions name exactly delegate and stop_work", () => {
  const names = toolNames(readFileSync(path.join(root, toolDefinition), "utf8"));
  assert.deepEqual([...new Set(names)].sort(), ["delegate", "stop_work"]);
});

test("reads tool names and ignores comments", () => {
  const source = `// name: "hidden"
export const TOOLS = [{ name: "delegate" }, { name: 'stop_work' }];`;
  assert.deepEqual(toolNames(source), ["delegate", "stop_work"]);
});

test("a provider sends only the tools its session config carries", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.ts$/.test(entry.name) && !/\.test(?:-support)?\.ts$/.test(entry.name)) {
        for (const expression of toolsDeclarations(readFileSync(path.join(root, file), "utf8"))) {
          if (!providesNoTools(expression)) offenders.push(`${file}: tools ${expression}`);
        }
      }
    }
  };
  walk(providersDir);
  assert.deepEqual(offenders, []);
});

test("tells a tool list of its own from the session config's", () => {
  const own = toolsDeclarations(`const body = {
  tools: [{ name: "delegate" }],
  other: 1,
};
const tools = LIVE_VOICE_TOOLS;
send({ tools: request.config.tools.map(toWire), model });
const none = { tools: [] };`);
  assert.deepEqual(own, [
    '[{ name: "delegate" }]',
    "LIVE_VOICE_TOOLS",
    "request.config.tools.map(toWire)",
    "[]",
  ]);
  assert.deepEqual(own.map(providesNoTools), [false, false, true, true]);
});

test("does not mistake a type annotation or a comparison for a tool list", () => {
  assert.deepEqual(toolsDeclarations("interface Config { tools: readonly Tool[] }"), [
    "readonly Tool[]",
  ]);
  assert.equal(providesNoTools("readonly Tool[]"), true);
  assert.deepEqual(toolsDeclarations("if (tools == null) return;"), []);
});
