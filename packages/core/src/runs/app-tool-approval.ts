import type {
  EffectiveApprovalTarget,
  RpcInput,
  RpcOutput,
  ActionApprovalRule as StoredActionApprovalRule,
} from "@rakazo/contracts";
import { humanizeToolName } from "../messages/events.js";
import type { ActionApprovalRule, ApprovalMode } from "./action-approval.js";
import {
  APPROVAL_RULE_EFFECTS,
  approvalRuleApplies,
  connectorToolRequiresApproval,
} from "./action-approval.js";

export type AppPermissionTool = RpcOutput<"connections/tools">[number];
export type AppToolPermission = ActionApprovalRule["effect"] | "default";
export type AppToolPermissionChange = { key: string; permission: AppToolPermission };

export function appToolPermissionChoices(mode: ApprovalMode | null | undefined) {
  return [
    { permission: "default", disabled: false },
    ...APPROVAL_RULE_EFFECTS.map((permission) => ({
      permission,
      disabled: !approvalRuleApplies(mode, permission),
    })),
  ] satisfies { permission: AppToolPermission; disabled: boolean }[];
}

export function groupAppPermissionTools(tools: readonly AppPermissionTool[]) {
  const reads: AppPermissionTool[] = [];
  const other: AppPermissionTool[] = [];
  for (const tool of tools) {
    const name = tool.approvalKey?.startsWith("mcp__") ? tool.approvalKey : tool.name;
    const group = connectorToolRequiresApproval(name, tool.readOnly) ? other : reads;
    group.push(tool);
  }
  return { reads, other };
}

export function appToolRules(rules: readonly StoredActionApprovalRule[]) {
  return new Map(
    rules
      .filter((rule) => rule.matchKind === "tool")
      .map((rule) => [rule.matchValue.toLowerCase(), rule]),
  );
}

type AppToolPermissionRequest =
  | { kind: "set"; input: RpcInput<"approvalRules/set"> }
  | { kind: "remove"; input: RpcInput<"approvalRules/remove"> };

export function appToolPermissionRequest(
  { key, permission }: AppToolPermissionChange,
  rules: ReturnType<typeof appToolRules>,
  expectedTarget: EffectiveApprovalTarget,
): AppToolPermissionRequest | undefined {
  if (permission === "default") {
    const rule = rules.get(key.toLowerCase());
    return rule ? { kind: "remove", input: { id: rule.id, expectedTarget } } : undefined;
  }
  return {
    kind: "set",
    input: { effect: permission, matchKind: "tool", matchValue: key, expectedTarget },
  };
}

const APP_TOOL_RULE_PREFIX = "app-tool/";

export function appToolApprovalKey(route?: {
  connectionId?: string;
  connectorId: string;
  resourceId?: string;
  toolName: string;
}): string | undefined {
  if (!route?.connectionId || !route.resourceId) return undefined;
  return (
    APP_TOOL_RULE_PREFIX + JSON.stringify([route.connectorId, route.resourceId, route.toolName])
  );
}

export function connectorToolApprovalIdentity(
  name: string,
  route?: Parameters<typeof appToolApprovalKey>[0],
) {
  const approvalName = route?.connectionId ? route.toolName : name;
  const aliases = approvalName === name ? [] : [name];
  const appKey = appToolApprovalKey(route);
  if (appKey) aliases.push(appKey);
  return { name: approvalName, aliases };
}

/** An app tool rule's app and action names, or undefined for any other rule. */
export function approvalRuleParts(
  rule: ActionApprovalRule,
): { app: string; action: string } | undefined {
  if (rule.matchKind !== "tool" || !rule.matchValue.startsWith(APP_TOOL_RULE_PREFIX)) return;
  try {
    const parts: unknown = JSON.parse(rule.matchValue.slice(APP_TOOL_RULE_PREFIX.length));
    if (Array.isArray(parts) && typeof parts[1] === "string" && typeof parts[2] === "string") {
      return { app: humanizeToolName(parts[1]), action: humanizeToolName(parts[2]) };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

/** A site reads as itself; a tool, app or older category by its name. */
export function approvalRuleLabel(rule: ActionApprovalRule): string {
  if (rule.matchKind === "site") return rule.matchValue;
  const parts = approvalRuleParts(rule);
  if (parts) return `${parts.app} · ${parts.action}`;
  return humanizeToolName(rule.matchValue);
}
