import {
  expandPeerReplies,
  foldPeerReplies,
  peerExchangeLines,
  projectBotMentions,
  projectMessageReactions,
  shouldShowBotSenderName,
} from "@rakazo/core";
import { useMemo, useState } from "react";
import type { MobileMessage } from "../api/mobile-types";
import {
  applyLocalChoiceDismissals,
  hasVisibleMessagePresentation,
} from "../messages/message-presentation";
import { useToolActivityPreference } from "../preferences/tool-activity";

/**
 * What the chat draws from its messages: peer replies folded under their marker until expanded,
 * mentions and reactions folded into the message they belong to, and choices the user dismissed
 * here hidden.
 */
export function useThreadTranscript(messages: MobileMessage[] | undefined) {
  const showActivity = useToolActivityPreference();
  const [dismissedChoiceQuestions, setDismissedChoiceQuestions] = useState<
    ReadonlyMap<string, ReadonlySet<string>>
  >(() => new Map());
  const [expandedPeerMarkers, setExpandedPeerMarkers] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const showBotSenderName = useMemo(
    () =>
      shouldShowBotSenderName({
        isGroup: false,
        speakerBotIds: (messages ?? [])
          .filter((message) => message.role === "bot")
          .map((message) => message.botId),
      }),
    [messages],
  );
  const peerTranscript = useMemo(
    () => foldPeerReplies(messages ?? [], { includePeerReceipts: true }),
    [messages],
  );
  const reactionView = useMemo(() => {
    const mentionView = projectBotMentions(
      expandPeerReplies(peerTranscript, expandedPeerMarkers)
        .map((message) => {
          const dismissed = dismissedChoiceQuestions.get(message.id);
          const visible =
            showActivity || !message.blocks.some((block) => block.kind === "steps")
              ? message.blocks
              : message.blocks.filter((block) => block.kind !== "steps");
          const blocks = dismissed ? applyLocalChoiceDismissals(visible, dismissed) : visible;
          return blocks === message.blocks ? message : { ...message, blocks: [...blocks] };
        })
        .filter((message) => hasVisibleMessagePresentation(message.blocks)),
    );
    return {
      ...projectMessageReactions(mentionView.visibleMessages),
      mentions: mentionView.mentions,
      foldedInto: mentionView.foldedInto,
    };
  }, [dismissedChoiceQuestions, expandedPeerMarkers, peerTranscript, showActivity]);

  function dismissChoice(messageId: string, question: string) {
    setDismissedChoiceQuestions((current) => {
      const existing = current.get(messageId);
      if (existing?.has(question)) return current;
      const next = new Map(current);
      const questions = new Set(existing);
      questions.add(question);
      next.set(messageId, questions);
      return next;
    });
  }

  const exchanges = useMemo(
    () =>
      peerExchangeLines({
        ...peerTranscript,
        messages: reactionView.visibleMessages,
      }),
    [peerTranscript, reactionView],
  );
  const visibleMessages = useMemo(
    () =>
      reactionView.visibleMessages.filter(
        (message) => !exchanges.lineOf.has(message.id) || exchanges.lines.has(message.id),
      ),
    [reactionView, exchanges],
  );

  return {
    showBotSenderName,
    peerTranscript,
    reactionView,
    setExpandedPeerMarkers,
    dismissChoice,
    exchanges,
    visibleMessages,
  };
}
