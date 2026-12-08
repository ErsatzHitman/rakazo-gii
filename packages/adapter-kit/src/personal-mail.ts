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

/** The most body characters one listed message carries. */
export const MAIL_BODY_MAX = 4000;

export type InboxLookup = {
  /** Messages received longer ago than this many milliseconds are left out. */
  sinceMs: number;
  total: number;
  /** Also read each message's plain-text body and conversation id, for reading tasks out of mail. */
  bodies?: boolean;
};

/** One inbox message as listed: sender and subject, a short preview, the mailbox's own signals, and a body only when asked for. */
export type InboxMessage = {
  id: string;
  fromName?: string;
  fromAddress: string;
  subject: string;
  /** The start of the body, plain text and cut short. */
  preview: string;
  /** The body as plain text, cut to `MAIL_BODY_MAX` characters. Present only when the lookup asked for bodies. */
  body?: string;
  /** The provider's conversation id, shared by the messages of one thread. Present only when the lookup asked for bodies. */
  thread?: string;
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
