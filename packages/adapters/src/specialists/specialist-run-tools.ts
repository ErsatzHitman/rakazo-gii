import { narrowToolsToScope } from "@rakazo/core";
import { JsonColumnMismatchError, readJsonColumn } from "@rakazo/db";
import { z } from "zod";
import { SPECIALIST_TOOL_AREAS } from "../tools/builtin-tool-bridge.js";

const ToolScope = z.array(z.string()).nullable();

/**
 * The tool scope a helper run started with, or null for the helper's usual tools. It decides
 * access, so an unreadable value rejects the run rather than falling back to every tool.
 */
export function runToolScope(run: { id: string; specialistToolScope: unknown }): string[] | null {
  return readJsonColumn(
    ToolScope,
    run.specialistToolScope ?? null,
    { table: "runs", column: "specialistToolScope", id: run.id },
    "reject",
  );
}

/**
 * Whether the run carries exactly this tool scope (in any order). A scope that cannot be read is
 * no match, so a damaged row is never mistaken for a scoped run.
 */
export function scopeIs(
  run: { id: string; specialistToolScope: unknown },
  scope: readonly string[],
): boolean {
  try {
    const stored = runToolScope(run);
    return stored?.length === scope.length && scope.every((tool) => stored.includes(tool));
  } catch (error) {
    if (error instanceof JsonColumnMismatchError) return false;
    throw error;
  }
}

/**
 * Keeps the tools a run's scope allows. It only removes tools, so a scope never adds one, except
 * those named in `alwaysKeep` that the run was already offered: a scheduled run keeps its
 * delegation tools although its stored scope never names them. A scope always keeps the question
 * tool, so a run nobody is there to answer (`unattended`) drops it.
 */
export function narrowRunTools<T extends { name: string }>(
  tools: readonly T[],
  scope: readonly string[] | null,
  options: { unattended?: boolean; alwaysKeep?: readonly string[] } = {},
): T[] {
  const kept = new Set(narrowToolsToScope(tools, scope, SPECIALIST_TOOL_AREAS));
  return tools.filter(
    (tool) =>
      (kept.has(tool) || options.alwaysKeep?.includes(tool.name)) &&
      !(options.unattended && tool.name === "ask_user"),
  );
}
