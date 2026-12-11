import { readPointer } from "./ui-pointer.js";
import type { UiFormat } from "./ui-surface-schema.js";
import { UI_SURFACE_LIMITS } from "./ui-surface-schema.js";

/**
 * Where an expression is evaluated: the data model, the List item it sits in (if any), and the
 * args of the button that ran the action (if any).
 */
export type UiScope = {
  data: unknown;
  item?: unknown;
  index?: number;
  args?: Record<string, unknown>;
  locale?: string;
};

type Operator = {
  /** What the operator's argument must look like, checked before anything runs. */
  arity: "value" | "list" | "pair" | "triple" | "string" | "true" | "object";
  keys?: readonly string[];
};

/** The closed set of expressions a surface may use. Anything else is rejected when it is shown. */
export const UI_OPERATORS = {
  $path: { arity: "string" },
  $item: { arity: "string" },
  $index: { arity: "true" },
  $arg: { arity: "string" },
  $not: { arity: "value" },
  $and: { arity: "list" },
  $or: { arity: "list" },
  $eq: { arity: "pair" },
  $ne: { arity: "pair" },
  $gt: { arity: "pair" },
  $gte: { arity: "pair" },
  $lt: { arity: "pair" },
  $lte: { arity: "pair" },
  $if: { arity: "triple" },
  $default: { arity: "pair" },
  $add: { arity: "list" },
  $sub: { arity: "list" },
  $mul: { arity: "list" },
  $div: { arity: "list" },
  $min: { arity: "list" },
  $max: { arity: "list" },
  $round: { arity: "list" },
  $concat: { arity: "list" },
  $count: { arity: "value" },
  $format: { arity: "object", keys: ["value", "as", "currency", "digits"] },
  $sum: { arity: "object", keys: ["items", "field"] },
  $pluck: { arity: "object", keys: ["items", "field"] },
  $filter: { arity: "object", keys: ["items", "where"] },
  $sort: { arity: "object", keys: ["items", "by", "desc"] },
  $join: { arity: "object", keys: ["items", "separator"] },
} as const satisfies Record<string, Operator>;
export type UiOperator = keyof typeof UI_OPERATORS;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The operator an object is, when it has exactly one key and that key starts with `$`. */
export function uiOperatorOf(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0]?.startsWith("$") ? keys[0] : undefined;
}

function argumentIssue(operator: Operator, argument: unknown): string | undefined {
  switch (operator.arity) {
    case "string":
      return typeof argument === "string" ? undefined : "takes a string";
    case "true":
      return argument === true ? undefined : "takes true";
    case "value":
      return undefined;
    case "list":
      return Array.isArray(argument) && argument.length >= 1 && argument.length <= 32
        ? undefined
        : "takes an array of 1 to 32 values";
    case "pair":
      return Array.isArray(argument) && argument.length === 2 ? undefined : "takes [a, b]";
    case "triple":
      return Array.isArray(argument) && argument.length === 3
        ? undefined
        : "takes [condition, then, else]";
    case "object": {
      if (!isRecord(argument)) return `takes an object with ${operator.keys?.join(", ")}`;
      const unknown = Object.keys(argument).filter((key) => !operator.keys?.includes(key));
      return unknown.length ? `does not take ${unknown.join(", ")}` : undefined;
    }
  }
}

/** Problems in a value's expressions, each as `path: message`, empty when all are valid. */
export function uiExpressionIssues(value: unknown, path: string, depth = 0): string[] {
  if (depth > UI_SURFACE_LIMITS.expressionDepth) return [`${path}: nested too deeply`];
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      uiExpressionIssues(entry, `${path}/${index}`, depth + 1),
    );
  }
  if (!isRecord(value)) return [];
  const name = uiOperatorOf(value);
  if (name === undefined) {
    const dollar = Object.keys(value).find((key) => key.startsWith("$"));
    if (dollar) return [`${path}: an expression object has exactly one key (${dollar})`];
    return Object.entries(value).flatMap(([key, entry]) =>
      uiExpressionIssues(entry, `${path}/${key}`, depth + 1),
    );
  }
  const operator = (UI_OPERATORS as Record<string, Operator>)[name];
  if (!operator) return [`${path}: unknown expression ${name}`];
  const argument = value[name];
  const issue = argumentIssue(operator, argument);
  if (issue) return [`${path}: ${name} ${issue}`];
  if (name === "$path" && typeof argument === "string" && !argument.startsWith("/")) {
    return [`${path}: $path takes a JSON Pointer starting with /`];
  }
  if (operator.arity === "string" || operator.arity === "true") return [];
  return uiExpressionIssues(argument, `${path}/${name}`, depth + 1);
}

function field(item: unknown, name: string): unknown {
  if (!name) return item;
  let current = item;
  for (const key of name.split(".")) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function number(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "object" && typeof b === "object" && a && b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

function compare(a: unknown, b: unknown): number | undefined {
  const x = number(a);
  const y = number(b);
  if (x !== undefined && y !== undefined) return x - y;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  return undefined;
}

const UI_FORMATS = ["number", "currency", "percent", "date", "datetime"] as const;

/** Text for a value shown to a person: numbers in the reader's locale, nothing for null. */
export function uiText(value: unknown, locale?: string): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString(locale) : "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((entry) => uiText(entry, locale)).join(", ");
  return JSON.stringify(value);
}

/** A value formatted as `format` says; text that is not a number or date is returned as is. */
export function formatUiValue(value: unknown, format: UiFormat, locale?: string): string {
  const digits = format.digits;
  try {
    if (format.as === "date" || format.as === "datetime") {
      const date = new Date(typeof value === "number" ? value : String(value ?? ""));
      if (Number.isNaN(date.getTime())) return uiText(value, locale);
      return format.as === "date"
        ? date.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" })
        : date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
    }
    const amount = number(value);
    if (amount === undefined) return uiText(value, locale);
    const fraction =
      digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits };
    if (format.as === "currency") {
      return amount.toLocaleString(locale, {
        style: "currency",
        currency: format.currency ?? "USD",
        ...fraction,
      });
    }
    if (format.as === "percent") {
      return amount.toLocaleString(locale, { style: "percent", ...fraction });
    }
    return amount.toLocaleString(locale, fraction);
  } catch (error) {
    // An engine without that currency or locale: the plain value still says what it is.
    if (error instanceof RangeError) return uiText(value, locale);
    throw error;
  }
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function arithmetic(values: unknown[], step: (a: number, b: number) => number): number | null {
  const numbers = values.map(number);
  if (numbers.some((entry) => entry === undefined)) return null;
  const [first, ...rest] = numbers as number[];
  const result = rest.reduce(step, first ?? 0);
  return Number.isFinite(result) ? result : null;
}

/**
 * The value an expression stands for in `scope`. Literals come back as they are (objects and
 * arrays with their entries evaluated); a missing path or a bad operand gives `null`, never a
 * throw, so one wrong expression blanks one value instead of the whole surface.
 */
export function evaluateUiValue(value: unknown, scope: UiScope, depth = 0): unknown {
  if (depth > UI_SURFACE_LIMITS.expressionDepth) return null;
  if (Array.isArray(value)) return value.map((entry) => evaluateUiValue(entry, scope, depth + 1));
  if (!isRecord(value)) return value;
  const name = uiOperatorOf(value);
  if (name === undefined) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, evaluateUiValue(entry, scope, depth + 1)]),
    );
  }
  const argument = value[name];
  const at = (entry: unknown) => evaluateUiValue(entry, scope, depth + 1);
  const list = () => items(argument).map(at);
  const options = isRecord(argument) ? argument : {};
  switch (name) {
    case "$path":
      return typeof argument === "string" ? (readPointer(scope.data, argument) ?? null) : null;
    case "$item":
      return typeof argument === "string" ? (field(scope.item, argument) ?? null) : null;
    case "$index":
      return scope.index ?? null;
    case "$arg":
      return typeof argument === "string" && scope.args && Object.hasOwn(scope.args, argument)
        ? (scope.args[argument] ?? null)
        : null;
    case "$not":
      return !truthy(at(argument));
    case "$and":
      return items(argument).every((entry) => truthy(at(entry)));
    case "$or":
      return items(argument).some((entry) => truthy(at(entry)));
    case "$eq":
    case "$ne": {
      const [a, b] = list();
      return name === "$eq" ? same(a, b) : !same(a, b);
    }
    case "$gt":
    case "$gte":
    case "$lt":
    case "$lte": {
      const [a, b] = list();
      const order = compare(a, b);
      if (order === undefined) return false;
      if (name === "$gt") return order > 0;
      if (name === "$gte") return order >= 0;
      if (name === "$lt") return order < 0;
      return order <= 0;
    }
    case "$if": {
      const [condition, then, otherwise] = items(argument);
      return truthy(at(condition)) ? at(then) : at(otherwise);
    }
    case "$default": {
      const [first, fallback] = items(argument);
      const result = at(first);
      return result === null || result === undefined || result === "" ? at(fallback) : result;
    }
    case "$add":
      return arithmetic(list(), (a, b) => a + b);
    case "$sub":
      return arithmetic(list(), (a, b) => a - b);
    case "$mul":
      return arithmetic(list(), (a, b) => a * b);
    case "$div":
      return arithmetic(list(), (a, b) => (b === 0 ? Number.NaN : a / b));
    case "$min":
      return arithmetic(list(), Math.min);
    case "$max":
      return arithmetic(list(), Math.max);
    case "$round": {
      const [amount, places] = list();
      const n = number(amount);
      const p = Math.min(Math.max(Math.trunc(number(places) ?? 0), 0), 6);
      return n === undefined ? null : Math.round(n * 10 ** p) / 10 ** p;
    }
    case "$concat":
      return list()
        .map((entry) => uiText(entry, scope.locale))
        .join("");
    case "$count": {
      const counted = at(argument);
      if (Array.isArray(counted)) return counted.length;
      return typeof counted === "string" ? [...counted].length : 0;
    }
    case "$format": {
      const as = UI_FORMATS.find((format) => format === options.as);
      if (!as) return uiText(at(options.value), scope.locale);
      const currency = typeof options.currency === "string" ? options.currency : undefined;
      const digits = number(options.digits);
      return formatUiValue(
        at(options.value),
        { as, currency, digits: digits === undefined ? undefined : Math.trunc(digits) },
        scope.locale,
      );
    }
    case "$sum": {
      const name = typeof options.field === "string" ? options.field : "";
      return items(at(options.items)).reduce<number>(
        (total, item) => total + (number(field(item, name)) ?? 0),
        0,
      );
    }
    case "$pluck": {
      const name = typeof options.field === "string" ? options.field : "";
      return items(at(options.items)).map((item) => field(item, name) ?? null);
    }
    case "$filter":
      return items(at(options.items)).filter((item, index) =>
        truthy(evaluateUiValue(options.where, { ...scope, item, index }, depth + 1)),
      );
    case "$sort": {
      const by = typeof options.by === "string" ? options.by : "";
      const sorted = [...items(at(options.items))].sort(
        (a, b) => compare(field(a, by), field(b, by)) ?? 0,
      );
      return options.desc === true ? sorted.reverse() : sorted;
    }
    case "$join": {
      const separator = typeof options.separator === "string" ? options.separator : ", ";
      return items(at(options.items))
        .map((entry) => uiText(entry, scope.locale))
        .join(separator);
    }
    default:
      return null;
  }
}
