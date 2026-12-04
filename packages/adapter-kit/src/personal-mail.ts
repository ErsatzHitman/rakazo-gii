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

/** What the owner can recall about one message: never a body, preview or attachment. */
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
}
