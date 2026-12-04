import type { AdapterContext, ConnectedConnector } from "./types.js";

/** The name an owner's approval rules see for a read of connected mail. */
export const MAIL_READ_POLICY_TOOL = "read_connected_mail";

export type MailLookup = {
  /** Plain SMTP addresses, already validated by the caller. */
  addresses: string[];
  perAddress: number;
  total: number;
  /** Messages older than this many milliseconds are left out. */
  sinceMs: number;
};

/** What the owner can recall about one message: never a body or attachment. */
export type MailMessage = {
  id: string;
  /** The address from the lookup that this message is with. */
  with: string;
  /** True when the other person sent it, false when the owner did. */
  fromThem: boolean;
  subject: string;
  receivedAt: string;
};

export type MailResponse =
  | { status: "ok"; messages: MailMessage[] }
  | { status: "denied" | "unavailable" };

export type InboxLookup = {
  /** Messages received longer ago than this many milliseconds are left out. */
  sinceMs: number;
  total: number;
};

/** One inbox message as listed: sender and subject, a short preview, and the mailbox's own signals. */
export type InboxMessage = {
  id: string;
  fromName?: string;
  fromAddress: string;
  subject: string;
  /** The start of the body, plain text and cut short: the only message text an inbox listing carries. */
  preview: string;
  receivedAt: string;
  unread: boolean;
  /** The sender marked it important. */
  important: boolean;
  /** The mailbox sorted it to its main view rather than its other one. */
  focused: boolean;
};

export type InboxResponse =
  | { status: "ok"; messages: InboxMessage[]; more: boolean }
  | { status: "denied" | "unavailable" };

/** Read-only access to recent mail with named people, on one resolved connected account. */
export interface ConnectedMailProvider {
  supportsMail(connection: ConnectedConnector): boolean;
  /** The names the owner's approval rules may match this read by. */
  policy(connection: ConnectedConnector): { aliases: string[]; connectorKind: string };
  recentWithPeople(
    connection: ConnectedConnector,
    lookup: MailLookup,
    context: AdapterContext,
  ): Promise<MailResponse>;
  /** The newest inbox messages from the last `sinceMs`, newest first. */
  recentInbox(
    connection: ConnectedConnector,
    lookup: InboxLookup,
    context: AdapterContext,
  ): Promise<InboxResponse>;
}
