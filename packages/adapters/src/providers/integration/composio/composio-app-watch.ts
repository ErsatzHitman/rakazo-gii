import type {
  AdapterContext,
  AppWatchPreset,
  ConnectorCall,
  ConnectorTool,
} from "@rakazo/adapter-kit";
import { composioSlugKey } from "./composio-connection-state.js";

/**
 * Inbox mail from the last day. A date window keeps an older message from entering the list when
 * a newer one is archived, and the count is above a busy day's volume.
 */
const GMAIL_INBOX: AppWatchPreset = {
  tool: "GMAIL_FETCH_EMAILS",
  args: { query: "in:inbox newer_than:1d", max_results: 50 },
  track: ["messageId"],
  everyMinutes: 5,
};

const PRESETS = new Map<string, AppWatchPreset>([["gmail", GMAIL_INBOX]]);

/** How to watch a Composio toolkit for new items, or undefined for one with no confirmed read tool. */
export function composioAppWatch(slug: string): AppWatchPreset | undefined {
  return PRESETS.get(composioSlugKey(slug));
}

/** The toolkit that owns this watch tool, so a call by name can be matched to its connected account. */
export function composioWatchToolkit(tool: string): string | undefined {
  for (const [slug, preset] of PRESETS) if (preset.tool === tool) return slug;
  return undefined;
}

export function isWatchReadTool(tool: string): boolean {
  return composioWatchToolkit(tool) !== undefined;
}

/**
 * A watch's own tool, found by name for the one account that can run it. The tool router lists
 * only its session tools, so the app's action may be missing from discovery. Several accounts of
 * the app leave it unresolved, because a check must not guess whose mailbox to read.
 */
export function resolveComposioWatchCall(
  call: ConnectorCall,
  context: AdapterContext,
): { call: ConnectorCall; tool: ConnectorTool } | undefined {
  const toolkit = call.route ? undefined : composioWatchToolkit(call.tool);
  if (!toolkit) return undefined;
  const accounts = (context.connectedConnections ?? []).filter(
    (account) =>
      account.connectorId === "composio" && composioSlugKey(account.externalId) === toolkit,
  );
  if (accounts.length !== 1 || accounts[0]?.organizationId) return undefined;
  const route = { connectorId: "composio", toolName: call.tool };
  return {
    call: { ...call, route },
    tool: {
      name: call.tool,
      description: call.tool,
      inputSchema: { type: "object", properties: {} },
      readOnly: true,
      route,
    },
  };
}
