/** RFC 6901 tokens of an absolute pointer: `/a/b~1c` is `["a", "b/c"]`. */
export function pointerTokens(pointer: string): string[] {
  if (!pointer.startsWith("/")) return [];
  return pointer
    .slice(1)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
}

const BLOCKED_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function child(container: unknown, token: string): unknown {
  if (Array.isArray(container)) {
    const index = Number(token);
    return Number.isInteger(index) && index >= 0 ? container[index] : undefined;
  }
  if (isRecord(container) && Object.hasOwn(container, token)) return container[token];
  return undefined;
}

/** The value at `pointer`, or undefined when any step is missing. */
export function readPointer(data: unknown, pointer: string): unknown {
  let current = data;
  for (const token of pointerTokens(pointer)) {
    current = child(current, token);
    if (current === undefined) return undefined;
  }
  return current;
}

function written(container: unknown, tokens: string[], value: unknown): unknown {
  const [token, ...rest] = tokens;
  if (token === undefined) return value;
  if (BLOCKED_KEYS.has(token)) return container;
  if (Array.isArray(container)) {
    const index = token === "-" ? container.length : Number(token);
    if (!Number.isInteger(index) || index < 0 || index > container.length) return container;
    const next = [...container];
    next[index] = written(container[index], rest, value);
    return next;
  }
  const record = isRecord(container) ? container : {};
  return { ...record, [token]: written(record[token], rest, value) };
}

/**
 * A copy of `data` with `value` at `pointer`, making the objects on the way. `-` appends to an
 * array; an index past the end, or a key that would reach an object's prototype, changes nothing.
 */
export function writePointer(data: unknown, pointer: string, value: unknown): unknown {
  return written(data, pointerTokens(pointer), value);
}
