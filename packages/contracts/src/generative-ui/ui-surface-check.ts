import { uiExpressionIssues } from "./ui-expressions.js";
import type { UiComponent, UiSurface, UiSurfacePatch } from "./ui-surface-schema.js";
import {
  isUiInput,
  UI_SURFACE_LIMITS,
  UiSurfacePatchSchema,
  UiSurfaceSchema,
} from "./ui-surface-schema.js";

/** The components a component draws inside it, in order. */
export function uiChildIds(component: UiComponent): string[] {
  switch (component.type) {
    case "Column":
    case "Row":
    case "Card":
      return component.children;
    case "Tabs":
      return component.tabs.map((tab) => tab.child);
    case "List":
      return [component.template];
    default:
      return [];
  }
}

export function uiComponentsById(surface: UiSurface): Map<string, UiComponent> {
  return new Map(surface.components.map((component) => [component.id, component]));
}

/** Literal https URLs only: an expression is checked again when it is drawn. */
function literalUrlIssue(url: unknown, path: string): string | undefined {
  if (typeof url !== "string") return undefined;
  return isSafeUiUrl(url) ? undefined : `${path}: links and images must be https URLs`;
}

/** Whether a link or image URL may leave the surface: https only, no credentials. */
export function isSafeUiUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

function graphIssues(surface: UiSurface, byId: Map<string, UiComponent>): string[] {
  const issues: string[] = [];
  if (!byId.has(surface.root)) issues.push(`root: no component has id "${surface.root}"`);
  for (const component of surface.components) {
    for (const child of uiChildIds(component)) {
      if (!byId.has(child)) issues.push(`${component.id}: no component has id "${child}"`);
    }
  }
  if (issues.length) return issues;
  const visit = (id: string, path: string[]): string[] => {
    if (path.includes(id)) return [`${id}: contains itself (${[...path, id].join(" > ")})`];
    if (path.length >= UI_SURFACE_LIMITS.depth) {
      return [`${id}: nested more than ${UI_SURFACE_LIMITS.depth} levels deep`];
    }
    const component = byId.get(id);
    return component ? uiChildIds(component).flatMap((child) => visit(child, [...path, id])) : [];
  };
  return [...visit(surface.root, []), ...repeatedInputIssues(surface, byId)];
}

/** Inputs inside a List template would all write one pointer: rows use buttons with args. */
function repeatedInputIssues(surface: UiSurface, byId: Map<string, UiComponent>): string[] {
  const found = new Set<string>();
  const walk = (id: string, depth: number) => {
    const component = byId.get(id);
    if (!component || depth > UI_SURFACE_LIMITS.depth) return;
    if (isUiInput(component)) found.add(component.id);
    for (const child of uiChildIds(component)) walk(child, depth + 1);
  };
  for (const component of surface.components) {
    if (component.type === "List") walk(component.template, 0);
  }
  return [...found].map(
    (id) => `${id}: an input cannot repeat inside a List; give row buttons args instead`,
  );
}

/** Problems a valid-shaped surface still has, each as `where: message`, empty when none. */
export function checkUiSurface(surface: UiSurface): string[] {
  const issues: string[] = [];
  const byId = new Map<string, UiComponent>();
  for (const component of surface.components) {
    if (byId.has(component.id)) issues.push(`${component.id}: two components share this id`);
    byId.set(component.id, component);
  }
  issues.push(...graphIssues(surface, byId));
  const actions = surface.actions ?? {};
  if (Object.keys(actions).length > UI_SURFACE_LIMITS.actions) {
    issues.push(`actions: at most ${UI_SURFACE_LIMITS.actions}`);
  }
  for (const component of surface.components) {
    const { id, type: _type, ...props } = component;
    issues.push(...uiExpressionIssues(props, id));
    if (component.type === "Button") {
      const named = Array.isArray(component.action) ? component.action : [component.action];
      for (const action of named) {
        if (!Object.hasOwn(actions, action)) issues.push(`${id}: no action has id "${action}"`);
      }
    }
    if (component.type === "Image") {
      const issue = literalUrlIssue(component.url, id);
      if (issue) issues.push(issue);
    }
    if (component.type === "Slider" && component.min >= component.max) {
      issues.push(`${id}: min must be below max`);
    }
  }
  for (const [name, action] of Object.entries(actions)) {
    issues.push(...uiExpressionIssues(action, `actions/${name}`));
    if (action.type === "open") {
      const issue = literalUrlIssue(action.url, `actions/${name}`);
      if (issue) issues.push(issue);
    }
  }
  if (JSON.stringify(surface).length > UI_SURFACE_LIMITS.surfaceBytes) {
    issues.push(`surface: larger than ${UI_SURFACE_LIMITS.surfaceBytes} characters as JSON`);
  }
  return issues;
}

export type UiSurfaceResult =
  | { surface: UiSurface; issues?: undefined }
  | { issues: string[]; surface?: undefined };

function zodIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string[] {
  return error.issues.slice(0, 20).map((issue) => {
    const where = issue.path.map(String).join("/");
    return where ? `${where}: ${issue.message}` : issue.message;
  });
}

/** A surface from untrusted input, or the problems to fix, worded for the bot that wrote it. */
export function parseUiSurface(input: unknown): UiSurfaceResult {
  const parsed = UiSurfaceSchema.safeParse(input);
  if (!parsed.success) return { issues: zodIssues(parsed.error) };
  const issues = checkUiSurface(parsed.data);
  return issues.length ? { issues: issues.slice(0, 20) } : { surface: parsed.data };
}

/** `surface` changed by `patch` (components upserted by id, data and actions by key), checked. */
export function patchUiSurface(surface: UiSurface, input: unknown): UiSurfaceResult {
  const parsed = UiSurfacePatchSchema.safeParse(input);
  if (!parsed.success) return { issues: zodIssues(parsed.error) };
  const patch: UiSurfacePatch = parsed.data;
  const removed = new Set(patch.removeComponents ?? []);
  const replaced = new Map((patch.components ?? []).map((component) => [component.id, component]));
  const components = surface.components
    .filter((component) => !removed.has(component.id))
    .map((component) => replaced.get(component.id) ?? component);
  const kept = new Set(components.map((component) => component.id));
  components.push(...[...replaced.values()].filter((component) => !kept.has(component.id)));
  const data: Record<string, unknown> = { ...surface.data };
  for (const [key, value] of Object.entries(patch.data ?? {})) {
    if (value === null) delete data[key];
    else data[key] = value;
  }
  const actions: Record<string, unknown> = { ...surface.actions };
  for (const [key, value] of Object.entries(patch.actions ?? {})) {
    if (value === null) delete actions[key];
    else actions[key] = value;
  }
  return parseUiSurface({
    ...surface,
    ...(patch.title === undefined ? {} : { title: patch.title }),
    root: patch.root ?? surface.root,
    components,
    data,
    actions,
  });
}
