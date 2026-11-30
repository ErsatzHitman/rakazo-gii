import { useLingui } from "@lingui/react/macro";
import { useNavigation, useRoute, useRouter } from "expo-router";
import { useLayoutEffect } from "react";
import type { MobileBot } from "../../lib/api/mobile-types";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useConversationMenu } from "../../lib/chief/use-conversation-menu";
import { useResolvedAppearance } from "../../lib/native/native";
import { chatTitleRoute } from "../../lib/navigation/chat-settings-route";
import { useSpecialists } from "../../lib/specialists/use-specialists";
import { threadEdgeOptions } from "../../lib/thread/scroll/thread-edges";
import type { ChatTitle } from "./header/chat-header-title";
import { publishChatTitle } from "./header/chat-header-title";
import { conversationHeaderRight } from "./header/thread-header-right";

/**
 * The conversation's navigation header: its title (which opens the Chief of Staff's profile), the
 * specialists once there are any, and the account menu.
 */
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
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const { t } = useLingui();
  const navigation = useNavigation();
  // This screen's own route: its header title reads what this screen publishes, by key.
  const route = useRoute();
  const router = useRouter();
  const menu = useConversationMenu();
  const hasSpecialists = (useSpecialists().data?.length ?? 0) > 0;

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

  const menuLayout = JSON.stringify(menu.actions);
  const { label: menuLabel, onAction: onMenuAction } = menu;
  useLayoutEffect(() => {
    navigation.setOptions({
      title: titleName || t`Chief of Staff`,
      headerTitleAlign: "center",
      ...threadEdgeOptions(),
      ...conversationHeaderRight({
        specialists: hasSpecialists ? () => router.push("/specialists") : undefined,
        menu,
        color: tokens.foreground,
      }),
    });
  }, [
    navigation,
    router,
    t,
    tokens,
    colorScheme,
    hasSpecialists,
    titleName,
    menuLayout,
    menuLabel,
    onMenuAction,
  ]);
}
