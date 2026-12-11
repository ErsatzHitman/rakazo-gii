import { useLingui } from "@lingui/react/macro";
import { Stack, useRouter } from "expo-router";
import { useLayoutEffect, useMemo, useState } from "react";
import { useConversationMenu } from "../../lib/chief/use-conversation-menu";
import { usePaneLayout } from "../../lib/layout/pane-layout";
import type { DrawerHome } from "../../lib/navigation/drawer";
import { clearDrawerHome, publishDrawerHome } from "../../lib/navigation/drawer";
import { useSpecialists } from "../../lib/specialists/use-specialists";
import { drawerHeaderOptions } from "../thread/header/chat-route-header";
import { conversationHeaderRight } from "../thread/header/thread-header-right";

/** The signed-in home can open the drawer while its conversation is still unavailable. */
export function HomeNavigation({
  signedIn,
  chief,
}: {
  signedIn: boolean;
  chief: DrawerHome["chief"];
}) {
  const { t } = useLingui();
  const persistent = usePaneLayout()?.persistent ?? false;
  const router = useRouter();
  const botId = chief?.id;
  const botName = chief?.name;
  const canOpenSpecialists = signedIn && Boolean(botId);
  const specialists = useSpecialists({ enabled: canOpenSpecialists }).data;
  const showSpecialists = canOpenSpecialists && Boolean(specialists?.length);
  const menu = useConversationMenu({ enabled: signedIn, allowAddServer: !botId });
  const [owner] = useState(() => Symbol());
  // Keep the existing drawer open when a fresh read adds a destination or a choice.
  const menuLayout = JSON.stringify([menu.title, menu.detail, menu.actions]);
  const { onAction } = menu;

  useLayoutEffect(() => {
    if (signedIn) return () => clearDrawerHome(owner);
  }, [owner, signedIn]);

  useLayoutEffect(() => {
    if (!signedIn) return;
    publishDrawerHome(owner, {
      chief: botId ? { id: botId, name: botName ?? "" } : null,
      specialists: showSpecialists,
      menu: { ...menu, onAction },
    });
  }, [botId, botName, menuLayout, onAction, owner, showSpecialists, signedIn]);

  const options = useMemo(
    () => ({
      ...(!botId && { title: t`Chief of Staff` }),
      ...drawerHeaderOptions(signedIn && !persistent ? t`Open menu` : null),
      ...conversationHeaderRight({
        specialists: showSpecialists ? () => router.push("/specialists") : undefined,
      }),
    }),
    [botId, persistent, router, showSpecialists, signedIn, t],
  );
  return <Stack.Screen options={options} />;
}
