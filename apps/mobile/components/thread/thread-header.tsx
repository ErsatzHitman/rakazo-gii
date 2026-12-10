import { useLingui } from "@lingui/react/macro";
import { useRoute } from "expo-router";
import { useLayoutEffect } from "react";
import type { MobileBot } from "../../lib/api/mobile-types";
import { chatTitleRoute } from "../../lib/navigation/chat-settings-route";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import type { ChatTitle } from "./header/chat-header-title";
import { publishChatTitle } from "./header/chat-header-title";

/** The conversation supplies the avatar and name that open the Chief of Staff's profile. */
export function useThreadHeader({
  botId,
  titleBot,
  titleName,
  currentBotStatus,
  composingBots,
}: {
  botId?: string;
  titleBot?: ChatTitle["bot"];
  titleName?: string;
  currentBotStatus?: MobileBot["status"];
  /** Bots writing reply text right now, comma-separated. */
  composingBots: string;
}) {
  const { t } = useLingui();
  // This screen's own route: its header title reads what this screen publishes, by key.
  const route = useRoute();
  useScreenHeader({ title: titleName || t`Chief of Staff` });

  // The route draws the title from the screen's first frame; the conversation feeds it its data.
  const titleComposing = Boolean(botId) && composingBots.split(",").includes(botId ?? "");
  useLayoutEffect(
    () =>
      publishChatTitle(route.key, {
        bot: titleBot,
        status: currentBotStatus,
        composing: titleComposing,
        name: titleName,
        opens: chatTitleRoute({ botId, name: titleName }),
      }),
    [route.key, botId, titleBot, currentBotStatus, titleComposing, titleName],
  );
}
