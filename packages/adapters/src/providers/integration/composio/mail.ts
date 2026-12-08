import type { Composio, ToolProxyParams } from "@composio/core";
import type {
  AdapterContext,
  ConnectedConnector,
  ConnectedMailProvider,
  InboxLookup,
  InboxMessage,
  InboxResponse,
  MailLookup,
  MailMessage,
  MailResponse,
} from "@rakazo/adapter-kit";
import { MAIL_BODY_MAX } from "@rakazo/adapter-kit";
import { mapConcurrent } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import * as z from "zod";
import { isComposioOutage } from "./composio-errors.js";

type ProxyRequest = Omit<ToolProxyParams, "connectedAccountId">;
type Proxy = (request: ProxyRequest) => Promise<{ status: number; data?: unknown }>;

const graphUrl = "https://graph.microsoft.com/v1.0";
const SUBJECT_MAX = 200;
const PREVIEW_MAX = 200;
/** Outlook serves at most four concurrent requests per app and mailbox (Microsoft Graph service limits). */
const MAIL_CONCURRENCY = 4;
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

const graphInbox = z.object({
  value: z.array(
    z.object({
      id: z.string().min(1),
      subject: text,
      from: z
        .object({ emailAddress: z.object({ name: text, address: text }).optional() })
        .nullish(),
      receivedDateTime: z.string().min(1),
      isRead: z.boolean().nullish(),
      importance: text,
      bodyPreview: text,
      inferenceClassification: text,
      conversationId: text,
      body: z.object({ content: text }).nullish(),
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
  const reads = await mapConcurrent(
    addresses,
    MAIL_CONCURRENCY,
    async (address): Promise<MailResponse> => {
      // One address's outage costs only that address; any other failure, an abort included, stops all.
      const response = await proxy({
        method: "GET",
        endpoint: `${graphUrl}/me/messages`,
        parameters: [
          { in: "query", name: "$search", value: `"participants:${address}"` },
          { in: "query", name: "$top", value: 10 },
          { in: "query", name: "$select", value: "id,subject,from,receivedDateTime" },
        ],
      }).catch((error: unknown) => {
        if (!isComposioOutage(error)) throw error;
        return undefined;
      });
      if (!response) return { status: "unavailable" };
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
    },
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

/** Plain text of a preview: markup and control characters removed, whitespace collapsed, cut short. */
const plainPreview = (value: string | null | undefined) =>
  (value ?? "")
    .replace(/<[^>]*>/gu, " ")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim()
    .slice(0, PREVIEW_MAX);

/** Tags that end a line, then every other tag, comment, script and style block. */
const LINE_END_TAG = /<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6])\s*>/giu;
const MARKUP =
  /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<\/?[A-Za-z][A-Za-z0-9]*(?:\s[^>]*)?\/?>/giu;

/** Markup removed until none is left, so a tag hidden inside another cannot survive one pass. */
function withoutMarkup(value: string): string {
  let text = value;
  let previous: string;
  do {
    previous = text;
    text = text.replace(MARKUP, "");
  } while (text !== previous);
  return text;
}

/**
 * A body as plain text: markup and control characters other than line breaks removed, runs of
 * spaces and blank lines collapsed, cut to the body limit. Graph is asked for text already, so
 * markup is only stripped where a mailbox answers in HTML anyway.
 */
const plainBody = (value: string) =>
  withoutMarkup(value.replace(LINE_END_TAG, "\n"))
    .replace(/\r\n?/gu, "\n")
    .replace(/[^\P{Cc}\n]/gu, " ")
    .replace(/[^\S\n]+/gu, " ")
    .replace(/ ?\n ?/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim()
    .slice(0, MAIL_BODY_MAX);

/**
 * The newest inbox messages since a time, read from Graph: sender, subject, a short preview and
 * the mailbox's own importance and focused signals. A plain-text body and conversation id come
 * only when the lookup asks for bodies. Never an attachment.
 */
export async function executeConnectedInbox(
  proxy: Proxy,
  connection: ConnectedConnector,
  lookup: InboxLookup,
  now = new Date(),
): Promise<InboxResponse> {
  if (!supportsConnectedMail(connection)) return { status: "unavailable" };
  const since = new Date(now.getTime() - lookup.sinceMs).toISOString();
  const response = await proxy({
    method: "GET",
    endpoint: `${graphUrl}/me/mailFolders/inbox/messages`,
    parameters: [
      ...(lookup.bodies
        ? [{ in: "header" as const, name: "Prefer", value: 'outlook.body-content-type="text"' }]
        : []),
      { in: "query", name: "$filter", value: `receivedDateTime ge ${since}` },
      { in: "query", name: "$orderby", value: "receivedDateTime desc" },
      { in: "query", name: "$top", value: lookup.total + 1 },
      {
        in: "query",
        name: "$select",
        value: `id,subject,from,receivedDateTime,isRead,importance,bodyPreview,inferenceClassification${
          lookup.bodies ? ",body,conversationId" : ""
        }`,
      },
    ],
  });
  if (response.status === 401 || response.status === 403) return { status: "denied" };
  if (response.status < 200 || response.status >= 300) return { status: "unavailable" };
  const page = graphInbox.safeParse(response.data);
  if (!page.success) return { status: "unavailable" };
  const messages = page.data.value.flatMap((message): InboxMessage[] => {
    const at = Date.parse(message.receivedDateTime);
    const sender = message.from?.emailAddress;
    if (!Number.isFinite(at) || !sender?.address) return [];
    return [
      {
        id: message.id,
        ...(sender.name ? { fromName: sender.name } : {}),
        fromAddress: sender.address,
        subject: (message.subject ?? "").slice(0, SUBJECT_MAX),
        preview: plainPreview(message.bodyPreview),
        receivedAt: new Date(at).toISOString(),
        unread: message.isRead === false,
        important: message.importance?.toLowerCase() === "high",
        focused: message.inferenceClassification?.toLowerCase() === "focused",
        ...(lookup.bodies
          ? {
              body: plainBody(message.body?.content ?? ""),
              ...(message.conversationId ? { thread: message.conversationId } : {}),
            }
          : {}),
      },
    ];
  });
  return {
    status: "ok",
    messages: messages.slice(0, lookup.total),
    more: page.data.value.length > lookup.total,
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
  const withProxy = async <Result extends { status: string }>(
    connection: ConnectedConnector,
    context: AdapterContext,
    read: (proxy: Proxy) => Promise<Result>,
  ): Promise<Result | { status: "unavailable" }> => {
    const connectedAccountId = connection.providerRef?.trim();
    if (!connectedAccountId || !supportsConnectedMail(connection)) return { status: "unavailable" };
    try {
      const tools = await toolsForAccount(connection, connectedAccountId, context);
      if (!tools) return { status: "unavailable" };
      const proxy: Proxy = (request) => {
        context.signal.throwIfAborted();
        return tools.proxyExecute({ ...request, connectedAccountId }, { signal: context.signal });
      };
      return await read(proxy);
    } catch (error) {
      context.signal.throwIfAborted();
      if (!isComposioOutage(error)) throw error;
      getLogger().warn("Connected mail read failed", {
        errorType: error instanceof Error ? error.name : "unknown",
      });
      return { status: "unavailable" };
    }
  };
  return {
    supportsMail: supportsConnectedMail,
    policy: () => ({ aliases: ["OUTLOOK_LIST_MESSAGES"], connectorKind: "outlook" }),
    recentWithPeople: (connection, lookup, context) =>
      withProxy(connection, context, (proxy) => executeConnectedMail(proxy, connection, lookup)),
    recentInbox: (connection, lookup, context) =>
      withProxy(connection, context, (proxy) => executeConnectedInbox(proxy, connection, lookup)),
  };
}
