import type {
  AdapterContext,
  ConnectedConnector,
  ConnectedMailProvider,
  ManagedConnectorProvider,
} from "@rakazo/adapter-kit";
import { MAIL_READ_POLICY_TOOL } from "@rakazo/adapter-kit";
import type { ActionApprovalRule } from "@rakazo/core";
import { watchToolRefusal } from "@rakazo/core";

export type MailAccount = { connection: ConnectedConnector; provider: ConnectedMailProvider };

/**
 * The one personal account whose mail can be read: the account of `preferConnectionId` (the
 * calendar's, when it has mail), else the only one that has. None when there is no such account
 * or more than one could be meant.
 */
export function mailAccountFor(
  connectors: { managed(id: string): ManagedConnectorProvider | undefined } | undefined,
  ctx: Pick<AdapterContext, "connectedConnections">,
  preferConnectionId?: string,
): MailAccount | undefined {
  const accounts = (ctx.connectedConnections ?? []).flatMap((connection) => {
    const provider = connectors?.managed(connection.connectorId)?.mailProvider;
    return !connection.organizationId && provider?.supportsMail(connection)
      ? [{ connection, provider }]
      : [];
  });
  return (
    accounts.find(({ connection }) => connection.id === preferConnectionId) ??
    (accounts.length === 1 ? accounts[0] : undefined)
  );
}

/** Why the owner's rules do not let mail be read without asking, or null when they do. */
export function mailReadRefusal(account: MailAccount, rules: ActionApprovalRule[]): string | null {
  const policy = account.provider.policy(account.connection);
  return watchToolRefusal({
    toolName: MAIL_READ_POLICY_TOOL,
    toolAliases: policy.aliases,
    connectorKind: policy.connectorKind,
    readOnly: true,
    rules,
  });
}
