import { narrowToolsToScope } from "@rakazo/core";
import { readJsonColumn } from "@rakazo/db";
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
 * Keeps the tools a run's scope allows. It only removes tools, so a scope never adds one. A scope
 * always keeps the question tool, so a run nobody is there to answer (`unattended`) drops it.
 */
export function narrowRunTools<T extends { name: string }>(
  tools: readonly T[],
  scope: readonly string[] | null,
  options: { unattended?: boolean } = {},
): T[] {
  return narrowToolsToScope(tools, scope, SPECIALIST_TOOL_AREAS).filter(
    (tool) => !(options.unattended && tool.name === "ask_user"),
  );
}
