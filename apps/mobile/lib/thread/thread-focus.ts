import { bestEffort } from "@rakazo/logging/best-effort";
import { useFocusEffect, useNavigation } from "expo-router";
import type { RefObject } from "react";
import { useCallback, useEffect } from "react";
import { AppState } from "react-native";
import { selectedSpaceId } from "../api/api";
import { saveLastBotId } from "../inbox/last-bot";
import { cancelFocusPrompt, focusPromptThreadActive } from "../notifications/focus-prompt";
import {
  dismissThreadNotifications,
  setOpenNotificationThread,
} from "../notifications/live-notifications";
import { useOpenNotificationThread } from "../notifications/use-open-notification-thread";

/**
 * What the chat does while it is in front: clears its notifications, holds the bot's delayed
 * setup prompt, and catches up on read state and spoken replies on return.
 */
export function useThreadFocus({
  botId,
  notificationThreadId,
  refreshBots,
  markReadIfVisible,
  speakFinishedReplyRef,
}: {
  botId?: string;
  notificationThreadId?: string;
  refreshBots: () => Promise<unknown>;
  markReadIfVisible: () => void;
  speakFinishedReplyRef: RefObject<() => void>;
}) {
  const navigation = useNavigation();

  useEffect(() => {
    if (!notificationThreadId || AppState.currentState !== "active" || !navigation.isFocused())
      return;
    void setOpenNotificationThread({ botId, threadId: notificationThreadId }).catch(
      () => undefined,
    );
    void dismissThreadNotifications({ threadId: notificationThreadId }).catch(() => undefined);
  }, [botId, navigation, notificationThreadId]);

  // Cancel delayed setup only when leaving this bot's thread (unmount or botId
  // change). Blur alone is not leave — settings/computer push must keep the timer.
  useEffect(() => {
    if (!botId) return;
    return () => {
      cancelFocusPrompt(botId);
    };
  }, [botId]);

  // Covers returning from a pushed screen; the AppState listener covers returning from background.
  useFocusEffect(
    useCallback(() => {
      if (botId) {
        focusPromptThreadActive(botId);
        void bestEffort("remember the bot for shortcuts", saveLastBotId(botId, selectedSpaceId()));
      }
      void refreshBots();
      markReadIfVisible();
      speakFinishedReplyRef.current();
    }, [botId, markReadIfVisible, refreshBots]),
  );

  useOpenNotificationThread({
    botId,
    threadId: notificationThreadId,
    navigation,
    markReadIfVisible,
  });
}
