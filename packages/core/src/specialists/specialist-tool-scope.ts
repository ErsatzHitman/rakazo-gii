import { HELPER_REPORT_TOOL } from "@rakazo/contracts";

/** Tools a specialist always keeps: it asks the owner through the first and records how it ended with the second. */
export const SPECIALIST_ALWAYS_KEPT_TOOLS: readonly string[] = ["ask_user", HELPER_REPORT_TOOL];

/** A named group of tools a scope entry can stand for. */
export type SpecialistToolArea<T extends { name: string } = { name: string }> = {
  name: string;
  includes: (toolName: string, tool: T) => boolean;
};

/**
 * The tools a specialist may use: those of `tools` its `scope` names, either by tool name or by
 * area, plus the always-kept ones. `null` means the helper's normal tools, unchanged. It only
 * filters what it is given, so a scope can narrow but never widen.
 */
export function narrowToolsToScope<T extends { name: string }>(
  tools: readonly T[],
  scope: readonly string[] | null,
  areas: readonly SpecialistToolArea<T>[] = [],
): T[] {
  if (scope === null) return [...tools];
  const entries = new Set(scope.map((entry) => entry.trim().toLowerCase()));
  const chosenAreas = areas.filter((area) => entries.has(area.name.toLowerCase()));
  // An app tool named like an area must still pass that area's checks.
  for (const area of chosenAreas) entries.delete(area.name.toLowerCase());
  return tools.filter((tool) => {
    const name = tool.name.toLowerCase();
    return (
      entries.has(name) ||
      SPECIALIST_ALWAYS_KEPT_TOOLS.includes(name) ||
      chosenAreas.some((area) => area.includes(tool.name, tool))
    );
  });
}
