import type { Composio, ToolProxyParams } from "@composio/core";
import type {
  AdapterContext,
  ConnectedConnector,
  ConnectedMailProvider,
  MailLookup,
  MailMessage,
  MailResponse,
} from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import * as z from "zod";
import { isComposioOutage } from "./composio-errors.js";

type ProxyRequest = Omit<ToolProxyParams, "connectedAccountId">;
type Proxy = (request: ProxyRequest) => Promise<{ status: number; data?: unknown }>;

const graphUrl = "https://graph.microsoft.com/v1.0";
const SUBJECT_MAX = 200;
/** Plain addresses only: the value goes inside a quoted search clause, so nothing else may enter it. */
const SMTP_ADDRESS = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u;

const text = z.string().nullish();
const graphMessages = z.object({
  value: z.array(
    z.object({
      id: z.string().min(1),
      subject: text,
      from: z.object({ emailAddress: z.object({ address: text }).optional() }).nullish(),
      receivedDateTime: z.string().min(1),
    }),
  ),
});

export const supportsConnectedMail = (connection: ConnectedConnector) =>
  connection.externalId.toLowerCase() === "outlook";

export function isMailAddress(value: string): boolean {
  return value.length <= 254 && SMTP_ADDRESS.test(value);
}

/**
 * The newest messages between the owner and each address, read from Graph: subject, direction and
 * date only. Never a body, preview or attachment. A status other than ok says why nothing came.
 */
export async function executeConnectedMail(
  proxy: Proxy,
  connection: ConnectedConnector,
  lookup: MailLookup,
  now = new Date(),
): Promise<MailResponse> {
  if (!supportsConnectedMail(connection)) return { status: "unavailable" };
  const addresses = [...new Set(lookup.addresses.filter(isMailAddress))];
  if (!addresses.length) return { status: "ok", messages: [] };
  const oldest = now.getTime() - lookup.sinceMs;
  const reads = await Promise.all(
    addresses.map(async (address): Promise<MailResponse> => {
      const response = await proxy({
        method: "GET",
        endpoint: `${graphUrl}/me/messages`,
        parameters: [
          { in: "query", name: "$search", value: `"participants:${address}"` },
          { in: "query", name: "$top", value: 10 },
          { in: "query", name: "$select", value: "id,subject,from,receivedDateTime" },
        ],
      });
      if (response.status === 401 || response.status === 403) return { status: "denied" };
      if (response.status < 200 || response.status >= 300) return { status: "unavailable" };
      const page = graphMessages.safeParse(response.data);
      if (!page.success) return { status: "unavailable" };
      const messages = page.data.value
        .flatMap((message): Array<MailMessage & { at: number }> => {
          const at = Date.parse(message.receivedDateTime);
          if (!Number.isFinite(at) || at < oldest) return [];
          return [
            {
              id: message.id,
              with: address,
              fromThem:
                message.from?.emailAddress?.address?.toLowerCase() === address.toLowerCase(),
              subject: (message.subject ?? "").slice(0, SUBJECT_MAX),
              receivedAt: new Date(at).toISOString(),
              at,
            },
          ];
        })
        .sort((a, b) => b.at - a.at)
        .slice(0, lookup.perAddress)
        .map(({ at: _at, ...message }) => message);
      return { status: "ok", messages };
    }),
  );
  const answered = reads.flatMap((read) => (read.status === "ok" ? [read.messages] : []));
  if (!answered.length) return reads[0] ?? { status: "unavailable" };
  return {
    status: "ok",
    messages: answered
      .flat()
      .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
      .slice(0, lookup.total),
  };
}

/** Outlook through the owner-checked Composio account; the names rules may match it by live here. */
export function connectedMailProvider(
  toolsForAccount: (
    connection: ConnectedConnector,
    accountId: string,
    context: AdapterContext,
  ) => Promise<Pick<Composio["tools"], "proxyExecute"> | undefined>,
): ConnectedMailProvider {
  return {
    supportsMail: supportsConnectedMail,
    policy: () => ({ aliases: ["OUTLOOK_LIST_MESSAGES"], connectorKind: "outlook" }),
    recentWithPeople: async (connection, lookup, context) => {
      const connectedAccountId = connection.providerRef?.trim();
      if (!connectedAccountId || !supportsConnectedMail(connection))
        return { status: "unavailable" };
      try {
        const tools = await toolsForAccount(connection, connectedAccountId, context);
        if (!tools) return { status: "unavailable" };
        const proxy: Proxy = (request) => {
          context.signal.throwIfAborted();
          return tools.proxyExecute({ ...request, connectedAccountId }, { signal: context.signal });
        };
        return await executeConnectedMail(proxy, connection, lookup);
      } catch (error) {
        context.signal.throwIfAborted();
        if (!isComposioOutage(error)) throw error;
        getLogger().warn("Connected mail read failed", {
          errorType: error instanceof Error ? error.name : "unknown",
        });
        return { status: "unavailable" };
      }
    },
  };
}
