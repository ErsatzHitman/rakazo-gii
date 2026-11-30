import type { Bot } from "@rakazo/contracts";
import { chatUserBubbleColors } from "@rakazo/core";
import { useMemo, useRef } from "react";
import type { ChatTarget } from "../../lib/query/query";

/** The chat the shell shows: the one the route names, or the Chief of Staff to stand in for it. */
export function useActiveChat({
  botId,
  startChat,
  bots,
}: {
  botId: string | undefined;
  /** The chat reopened from cache when the shell started. */
  startChat: ChatTarget | undefined;
  bots: Bot[];
}) {
  // Until the route names the chat reopened from cache, that chat stands in for it.
  const routeChat = botId ? undefined : startChat;
  const active = bots.find((b) => b.id === (botId ?? routeChat?.botId)) ?? bots[0];
  const userBubble = useMemo(
    () => (active ? chatUserBubbleColors(active.color, active.id) : undefined),
    [active?.color, active?.id],
  );
  const activeBotId = useRef<string | undefined>(active?.id);
  activeBotId.current = active?.id;
  return { routeChat, active, activeBotId, userBubble };
}
