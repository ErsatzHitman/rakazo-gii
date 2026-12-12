import { useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@rakazo/contracts";
import { isRunWorking, displayName as safeDisplayName } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useSyncExternalStore } from "react";
import { Pressable } from "react-native";
import type { MobileBot } from "../../../lib/api/mobile-types";
import { dimOnPress } from "../../../lib/appearance/press";
import { useThemedStyles } from "../../../lib/native/native";
import type { ChatTitleRoute } from "../../../lib/navigation/chat-settings-route";
import { GlassSurface } from "../../native/glass-surface";
import { ChatTitleAvatar } from "./chat-title-avatar";
import { ChatTitleLabel } from "./chat-title-label";
import { createThreadHeaderStyles } from "./thread-header-styles";
/** What the open conversation shows in its title, once it has loaded its own data. */
export type ChatTitle = {
  bot: MobileBot | SpaceBot | undefined;
  status: string | undefined;
  composing: boolean;
  /** The bot's name, or undefined while only a placeholder is known. */
  name: string | undefined;
  /** Where tapping the title goes, or null when it opens nothing. */
  opens: ChatTitleRoute | null;
};

// The open conversation screens' titles, by screen (route key): two screens, as during a push, a
// pop or a cancelled swipe back, each keep their own. The conversation publishes its title here
// instead of replacing its header title, so the native title view is set once, when the screen
// is created.
const titles = new Map<string, ChatTitle>();
const listeners = new Set<() => void>();

/** Publishes a screen's title; returns the call that withdraws it when the screen goes. */
export function publishChatTitle(routeKey: string, title: ChatTitle): () => void {
  titles.set(routeKey, title);
  for (const listener of listeners) listener();
  return () => {
    if (titles.get(routeKey) !== title) return;
    titles.delete(routeKey);
    for (const listener of listeners) listener();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The conversation's title capsule: the Chief of Staff's avatar (or the avatar's reserved place)
 * and name, opening its profile. The route renders it from the screen's first native header,
 * until the open conversation publishes its own data.
 */
export function ChatHeaderTitle({ routeKey }: { routeKey: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createThreadHeaderStyles);
  const title = useSyncExternalStore(subscribe, () => titles.get(routeKey));
  const label = safeDisplayName(title?.name, t`Chief of Staff`) || t`Chief of Staff`;
  const opens = title?.opens ?? null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={
        title?.composing
          ? { text: t`Writing` }
          : isRunWorking(title?.status)
            ? { text: t`Working` }
            : undefined
      }
      accessibilityHint={opens ? t`Opens the assistant profile` : undefined}
      testID="chat-profile"
      disabled={!opens}
      onPress={() => {
        if (opens) router.push(opens);
      }}
      style={dimOnPress(styles.titleControl)}
    >
      <GlassSurface style={styles.titleCapsule} fallbackStyle={styles.titleCapsuleFill}>
        <ChatTitleAvatar
          bot={title?.bot}
          status={title?.status}
          composing={title?.composing ?? false}
        />
        <ChatTitleLabel label={label} placeholder={!title?.name} style={styles.title} />
      </GlassSurface>
    </Pressable>
  );
}
