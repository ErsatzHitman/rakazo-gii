import {
  BACKGROUND_HELPER_TRIGGER,
  isScheduledHelperRun,
  isScheduledResultRun,
  NESTED_HELPER_NONCE_PREFIX,
} from "@rakazo/core";
import { JsonColumnMismatchError, STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@rakazo/db";
import {
  BUILTIN_AGENT_TOOL_NAMES,
  READ_ONLY_AGENT_TOOLS,
  SUBAGENT_HIDDEN_TOOLS,
} from "../runs/tools/run-tool-selection.js";
import type { RunToolRules } from "../specialists/specialist-run-tools.js";
import { narrowRunTools, runToolScope } from "../specialists/specialist-run-tools.js";
import type { SpecialistTool } from "../tools/builtin-tool-bridge.js";
import { isConnectorRead } from "../tools/builtin-tool-bridge.js";
import { ROUTINE_RUN_HIDDEN_TOOLS } from "../tools/schedule-tools.js";

/** The delegation tools a scheduled run keeps beyond its stored tool scope, when it was offered them. */
export const SCHEDULED_DELEGATION_TOOLS: readonly string[] = ["run_subagent", "find_specialist"];

/** A second hop keeps built-in approvals but leaves connected app changes to the
 * first specialist. A rediscovered connector name must still designate a read. */
export function nestedToolAllowed(tool: SpecialistTool) {
  return BUILTIN_AGENT_TOOL_NAMES.has(tool.name)
    ? !SCHEDULED_DELEGATION_TOOLS.includes(tool.name)
    : isConnectorRead(tool);
}

function scheduledRead(tool: SpecialistTool) {
  if (SUBAGENT_HIDDEN_TOOLS.has(tool.name) || SCHEDULED_DELEGATION_TOOLS.includes(tool.name))
    return false;
  return BUILTIN_AGENT_TOOL_NAMES.has(tool.name)
    ? READ_ONLY_AGENT_TOOLS.has(tool.name)
    : isConnectorRead(tool);
}

/**
 * The tools a helper started by a scheduled run may use, decided in code from what its parent was
 * offered, never from what the model asks for. A tool stays only if the parent had it, it only
 * reads (a built-in on the read-only list, or a connector tool that declares a read and passes the
 * same name check an unattended watch holds its tools to), a helper may use it at all, and a saved
 * specialist's own scope allows it. Nobody can answer a helper, so it never keeps the question tool.
 */
export function scheduledHelperToolScope(
  parentOffered: readonly SpecialistTool[],
  specialistScope: readonly string[] | null,
): string[] {
  return narrowRunTools(parentOffered, specialistScope, { allowed: scheduledRead }).map(
    (tool) => tool.name,
  );
}

/**
 * The tool scope of the run that brings a scheduled helper's report back into the chat: what the
 * scheduled run itself was limited to, so the follow-up can do no more than it could. A
 * daily check-in may only ask the user, and a scope that cannot be read falls back to that too.
 * Null leaves a plain routine's tools as they are.
 */
export function scheduledResultToolScope(parent: {
  id: string;
  clientNonce: string | null;
  specialistToolScope: unknown;
}): string[] | null {
  if (parent.clientNonce?.startsWith(`${STRATEGIC_INITIATIVE_NONCE_PREFIX}:`)) return [];
  try {
    return runToolScope(parent);
  } catch (error) {
    if (error instanceof JsonColumnMismatchError) return [];
    throw error;
  }
}

/**
 * How a run in a scheduled lineage is narrowed beyond its stored tool scope: which tools it never
 * gets, whether nobody can answer it, and which delegation tools a scoped scheduled run keeps
 * although its stored scope (which tells a briefing from a preparation) never names them.
 */
export function scheduledToolRules(
  run: { trigger: string; clientNonce?: string | null },
  toolScope: readonly string[] | null,
): RunToolRules & { hidden: ReadonlySet<string> } {
  const scheduled = isScheduledHelperRun(run);
  const nested =
    run.trigger === BACKGROUND_HELPER_TRIGGER &&
    run.clientNonce?.startsWith(NESTED_HELPER_NONCE_PREFIX);
  return {
    // A connector's declared effect can change between delegation and execution or retry.
    exact: scheduled || Boolean(nested),
    ...(scheduled ? { allowed: scheduledRead } : nested ? { allowed: nestedToolAllowed } : {}),
    // A report's follow-up may not change routines, like the routine run itself.
    hidden: isScheduledResultRun(run) ? ROUTINE_RUN_HIDDEN_TOOLS : new Set(),
    // A scoped routine, a helper it started, and the follow-up of a scoped one have nobody to
    // answer, so they never get the question tool a scope keeps.
    unattended:
      (run.trigger === "routine" && toolScope !== null) ||
      scheduled ||
      (isScheduledResultRun(run) && Boolean(toolScope?.length)),
    ...(run.trigger === "routine" ? { alwaysKeep: SCHEDULED_DELEGATION_TOOLS } : {}),
  };
}
