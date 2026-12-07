export const message =
  "A live voice client never holds a provider credential. The key stays on the server: the client sends its offer or audio to the Rakazo API and gets only the answer or a short-lived relay ticket back. Remove the key, secret or token handling from this code.";

/** The client code that runs live voice calls, on web, desktop and mobile. */
export const LIVE_CLIENT_FILES = [
  "apps/web/src/lib/calls/live/**",
  "apps/web/src/components/call/**",
  "apps/mobile/lib/calls/live/**",
  "apps/mobile/modules/rakazo-voice-stream/**",
  "packages/chat-ui/src/**",
];

export const include = LIVE_CLIENT_FILES.map((glob) => `${glob}/*.{ts,tsx,kt,swift}`);

export const exclude = [
  "**/*.{test,spec}.*",
  "**/*{.,-}test-support.*",
  // Sends the key a person typed for their own model connection to the server to list its models.
  "packages/chat-ui/src/use-compatible-model-discovery.ts",
];

const CREDENTIAL =
  /\b(?:DEPLOYMENT_VOICE|client_secret|clientSecret|ephemeral\w*|api[_-]?key|apiKey)\b|Bearer\s+sk-/gi;

/**
 * The text with its comments blanked and every line kept, so a hit keeps its line number. Strings
 * stay: a provider literal in one is exactly what the rules look for.
 */
export function withoutComments(text) {
  let out = "";
  let blockDepth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (blockDepth > 0) {
      if (char === "/" && next === "*") {
        blockDepth += 1;
        i += 1;
      } else if (char === "*" && next === "/") {
        blockDepth -= 1;
        i += 1;
      } else if (char === "\n") out += "\n";
    } else if (char === "/" && next === "*") {
      blockDepth = 1;
      i += 1;
    } else if (char === "/" && next === "/") {
      while (i + 1 < text.length && text[i + 1] !== "\n") i += 1;
    } else if (char === '"' || char === "'" || char === "`") {
      const end = closingQuote(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else out += char;
  }
  return out;
}

/** Where the string opened at `start` ends. A quote or apostrophe string stops at the line's end. */
function closingQuote(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === quote) return i;
    else if (text[i] === "\n" && quote !== "`") return i - 1;
  }
  return text.length - 1;
}

/** Each match of `pattern` outside comments, as a `{ line, text }` hit that starts at its first line. */
export function matchesOutsideComments(text, pattern) {
  const code = withoutComments(text);
  const lines = text.split("\n");
  return [...code.matchAll(pattern)].map((match) => {
    const line = code.slice(0, match.index).split("\n").length;
    return { line, text: lines[line - 1].trim() };
  });
}

export function count(text) {
  return matchesOutsideComments(text, CREDENTIAL);
}
