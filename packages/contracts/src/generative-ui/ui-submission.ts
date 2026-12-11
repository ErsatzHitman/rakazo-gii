import type { UiScope } from "./ui-expressions.js";
import { evaluateUiValue, uiOperatorOf, uiText } from "./ui-expressions.js";
import { readPointer, writePointer } from "./ui-pointer.js";
import { uiChildIds, uiComponentsById } from "./ui-surface-check.js";
import type {
  UiAction,
  UiComponent,
  UiInputComponent,
  UiSubmission,
  UiSubmitted,
  UiSurface,
} from "./ui-surface-schema.js";
import { isUiInput, UI_SURFACE_LIMITS } from "./ui-surface-schema.js";

export type UiOption = { value: string | number | boolean; label: string };
export type UiInputError = "required" | "min" | "max" | "length" | "choice";

/** Items a list may grow to through `push`, so a tapped button cannot grow it without end. */
const PUSH_MAX = 1000;

/** The options a Select or Choice offers: `[{ value, label }]` or plain strings, in `scope`. */
export function uiOptions(component: UiInputComponent, scope: UiScope): UiOption[] {
  if (component.type !== "Select" && component.type !== "Choice") return [];
  const raw = evaluateUiValue(component.options, scope);
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, UI_SURFACE_LIMITS.options).flatMap((entry): UiOption[] => {
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") {
      return [{ value: entry, label: uiText(entry, scope.locale) }];
    }
    if (typeof entry !== "object" || entry === null || !("value" in entry)) return [];
    const value = entry.value;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      return [];
    }
    const label = "label" in entry ? uiText(entry.label, scope.locale) : "";
    return [{ value, label: label || uiText(value, scope.locale) }];
  });
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Why an input's value cannot be sent yet, or undefined when it can. */
export function uiInputError(
  component: UiInputComponent,
  value: unknown,
  scope: UiScope,
): UiInputError | undefined {
  if (isEmpty(value)) {
    return "required" in component && component.required ? "required" : undefined;
  }
  switch (component.type) {
    case "TextField":
      return typeof value === "string" &&
        [...value].length <= (component.maxLength ?? UI_SURFACE_LIMITS.text)
        ? undefined
        : "length";
    case "NumberField":
    case "Slider": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "choice";
      if (component.min !== undefined && value < component.min) return "min";
      if (component.max !== undefined && value > component.max) return "max";
      return undefined;
    }
    case "Toggle":
      return typeof value === "boolean" ? undefined : "choice";
    case "Select":
    case "Choice": {
      const offered = uiOptions(component, scope).map((option) => option.value);
      const picked = component.type === "Choice" && component.multiple ? value : [value];
      if (!Array.isArray(picked) || picked.length > UI_SURFACE_LIMITS.options) return "choice";
      return picked.every((entry) => offered.includes(entry as never)) ? undefined : "choice";
    }
  }
}

/** How far one slider step moves: `step`, else 1, else a hundredth of a range under 10. */
export function uiSliderStep(slider: Extract<UiInputComponent, { type: "Slider" }>): number {
  const range = slider.max - slider.min;
  return slider.step ?? (range >= 10 ? 1 : range / 100);
}

function isShown(component: UiComponent, scope: UiScope): boolean {
  return component.visible === undefined || Boolean(evaluateUiValue(component.visible, scope));
}

/**
 * The inputs a person can see on the surface with `data`, in drawing order. Inputs inside a
 * hidden component are left out, so a hidden required field never blocks sending.
 */
export function visibleUiInputs(surface: UiSurface, data: unknown): UiInputComponent[] {
  const byId = uiComponentsById(surface);
  const found: UiInputComponent[] = [];
  const scope: UiScope = { data };
  const walk = (id: string, depth: number) => {
    const component = byId.get(id);
    if (!component || depth > UI_SURFACE_LIMITS.depth || !isShown(component, scope)) return;
    if (isUiInput(component)) found.push(component);
    if (component.type === "List") return;
    for (const child of uiChildIds(component)) walk(child, depth + 1);
  };
  walk(surface.root, 0);
  return found;
}

/** Errors by input id for the inputs a person can see, empty when the surface can be sent. */
export function uiInputErrors(surface: UiSurface, data: unknown): Map<string, UiInputError> {
  const errors = new Map<string, UiInputError>();
  for (const input of visibleUiInputs(surface, data)) {
    const error = uiInputError(input, readPointer(data, input.bind), { data });
    if (error) errors.set(input.id, error);
  }
  return errors;
}

/** The data model after a `set`, `push` or `remove` action; other actions change nothing. */
export function applyUiAction(data: unknown, action: UiAction, scope: UiScope): unknown {
  switch (action.type) {
    case "set":
      return writePointer(data, action.path, evaluateUiValue(action.value, scope));
    case "push": {
      const current = readPointer(data, action.path);
      const list = Array.isArray(current) ? current : [];
      if (list.length >= PUSH_MAX) return data;
      return writePointer(data, action.path, [...list, evaluateUiValue(action.value, scope)]);
    }
    case "remove": {
      const current = readPointer(data, action.path);
      const index = evaluateUiValue(action.index, scope);
      if (!Array.isArray(current) || typeof index !== "number") return data;
      return writePointer(
        data,
        action.path,
        current.filter((_, at) => at !== index),
      );
    }
    default:
      return data;
  }
}

/** What a `submit` action sends from `data`: each visible input's value, and its context. */
export function uiSubmissionFor(
  surface: UiSurface,
  actionId: string,
  data: unknown,
  args?: Record<string, unknown>,
): UiSubmission | undefined {
  const action = surface.actions?.[actionId];
  if (action?.type !== "submit") return undefined;
  const values: Record<string, unknown> = {};
  for (const input of visibleUiInputs(surface, data)) {
    const value = readPointer(data, input.bind);
    values[input.bind] = value === undefined ? null : value;
  }
  const context = action.context
    ? (evaluateUiValue(action.context, { data, args }) as Record<string, unknown>)
    : undefined;
  return { action: actionId, values, ...(context ? { context } : {}) };
}

/** Inputs whose value always counts: none of the components above them can be hidden. */
function alwaysShownInputs(surface: UiSurface): Set<string> {
  const byId = uiComponentsById(surface);
  const shown = new Set<string>();
  const walk = (id: string, depth: number) => {
    const component = byId.get(id);
    if (!component || depth > UI_SURFACE_LIMITS.depth || component.visible !== undefined) return;
    if (isUiInput(component)) shown.add(component.id);
    if (component.type === "List") return;
    for (const child of uiChildIds(component)) walk(child, depth + 1);
  };
  walk(surface.root, 0);
  return shown;
}

/**
 * Why the server refuses `submission` for `surface`, or undefined when it may be sent. It checks
 * what the client cannot be trusted with: the action is a submit on this surface, every value is
 * for one of its inputs and has that input's type and bounds, and inputs that are always shown
 * and required have a value. Values computed into `context` are the person's to send.
 */
export function checkUiSubmission(
  surface: UiSurface,
  submission: UiSubmission,
): string | undefined {
  const action = surface.actions?.[submission.action];
  if (action?.type !== "submit") return "unknown_action";
  if (JSON.stringify(submission).length > UI_SURFACE_LIMITS.submissionBytes) return "too_large";
  const inputs = surface.components.filter(isUiInput);
  const byPointer = new Map(inputs.map((input) => [input.bind, input]));
  let data: unknown = surface.data ?? {};
  for (const [pointer, value] of Object.entries(submission.values)) {
    if (!byPointer.has(pointer)) return "unknown_value";
    data = writePointer(data, pointer, value);
  }
  for (const [pointer, value] of Object.entries(submission.values)) {
    const input = byPointer.get(pointer);
    if (!input) return "unknown_value";
    const error = uiInputError(input, value, { data: surface.data ?? {} });
    if (error === "required") continue;
    if (error) return "invalid_value";
  }
  for (const id of alwaysShownInputs(surface)) {
    const input = inputs.find((entry) => entry.id === id);
    if (input && uiInputError(input, readPointer(data, input.bind), { data }) === "required") {
      return "missing_value";
    }
  }
  return undefined;
}

/** The surface's data with what was sent written in, so a sent surface shows those values. */
export function submittedUiData(surface: UiSurface, submitted: UiSubmitted | undefined): unknown {
  let data: unknown = surface.data ?? {};
  for (const [pointer, value] of Object.entries(submitted?.values ?? {})) {
    data = writePointer(data, pointer, value);
  }
  return data;
}

function labelText(value: unknown, data: unknown): string {
  return uiText(evaluateUiValue(value, { data })).trim();
}

/** What an action is called: its own label, else the first button that runs it, else its id. */
export function uiActionLabel(surface: UiSurface, actionId: string, data: unknown): string {
  const action = surface.actions?.[actionId];
  if (action?.type === "submit" && action.label) return action.label;
  for (const component of surface.components) {
    if (component.type !== "Button") continue;
    const runs = Array.isArray(component.action) ? component.action : [component.action];
    if (!runs.includes(actionId)) continue;
    const text = uiOperatorOf(component.label) === "$item" ? "" : labelText(component.label, data);
    if (text) return text;
  }
  return actionId;
}

function valueText(input: UiInputComponent | undefined, value: unknown, data: unknown): string {
  if (input && (input.type === "Select" || input.type === "Choice")) {
    const options = uiOptions(input, { data });
    const named = (entry: unknown) =>
      options.find((option) => option.value === entry)?.label ?? uiText(entry);
    return Array.isArray(value) ? value.map(named).join(", ") : named(value);
  }
  return uiText(value);
}

const SUBMISSION_TEXT_MAX = 4000;

/**
 * The message a submit sends as the person: the action's name, then one `Label: value` line per
 * filled input in drawing order and one per context entry. Readable in the chat and by the bot.
 */
export function uiSubmissionText(surface: UiSurface, submission: UiSubmission): string {
  const data = submittedUiData(surface, { ...submission, at: "" });
  const lines = [uiActionLabel(surface, submission.action, data)];
  for (const input of surface.components.filter(isUiInput)) {
    if (!Object.hasOwn(submission.values, input.bind)) continue;
    const value = submission.values[input.bind];
    if (isEmpty(value)) continue;
    const label = labelText(input.label, data) || input.bind;
    lines.push(`${label}: ${valueText(input, value, data)}`);
  }
  for (const [key, value] of Object.entries(submission.context ?? {})) {
    if (!isEmpty(value)) lines.push(`${key}: ${uiText(value)}`);
  }
  const text = lines.join("\n");
  return text.length > SUBMISSION_TEXT_MAX ? `${text.slice(0, SUBMISSION_TEXT_MAX - 1)}…` : text;
}

/** How a surface reads in the bot's later context: its title, inputs, actions and what was sent. */
export function uiSurfaceHistoryText(
  surface: UiSurface,
  submitted: UiSubmitted | undefined,
): string {
  const data = submittedUiData(surface, submitted);
  const inputs = surface.components
    .filter(isUiInput)
    .map((input) => labelText(input.label, data) || input.bind);
  const actions = Object.keys(surface.actions ?? {}).map((id) => uiActionLabel(surface, id, data));
  const parts = [surface.title ? `interactive UI "${surface.title}"` : "interactive UI"];
  if (inputs.length) parts.push(`inputs: ${inputs.join(", ")}`);
  if (actions.length) parts.push(`actions: ${actions.join(", ")}`);
  if (submitted) parts.push(`sent: ${uiActionLabel(surface, submitted.action, data)}`);
  return `[${parts.join("; ")}]`;
}
