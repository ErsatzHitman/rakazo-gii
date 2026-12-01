import type { ThreadMessage } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useCallback } from "react";
import { hasOpenDialog } from "../../../lib/platform/has-open-dialog";

/** Replying to, quoting and marking unread a message in the open chat's transcript. */
export function useMessageActions({
  activeId,
  setReplyTarget,
  setReplyQuote,
  focusComposer,
  quoteBlocked,
  markBotUnread,
}: {
  activeId: string | undefined;
  setReplyTarget: (message: ThreadMessage | null) => void;
  setReplyQuote: (quote: string | null) => void;
  focusComposer: () => boolean;
  /** Something covers the chat (the computer, the drawer or a panel on a phone), so a quote waits. */
  quoteBlocked: boolean;
  markBotUnread: (id: string, messageId?: string) => Promise<unknown>;
}) {
  const replyToMessage = useCallback(
    (message: ThreadMessage) => {
      setReplyTarget(message);
      setReplyQuote(null);
    },
    [setReplyQuote, setReplyTarget],
  );
  const quoteMessage = useCallback(
    (message: ThreadMessage, quote: string) => {
      if (quoteBlocked || hasOpenDialog(document, true)) return;
      setReplyTarget(message);
      setReplyQuote(quote);
      focusComposer();
    },
    [setReplyQuote, setReplyTarget, focusComposer, quoteBlocked],
  );
  const markMessageUnread = useCallback(
    (message: ThreadMessage) => {
      if (activeId) void bestEffort("mark chat unread", markBotUnread(activeId, message.id));
    },
    [activeId, markBotUnread],
  );
  return { replyToMessage, quoteMessage, markMessageUnread };
}
