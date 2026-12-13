import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { typeScale } from "@rakazo/ui-tokens";
import { useIsFocused, useNavigation, usePreventRemove } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Image, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { RowTile } from "../components/ui/row-accessories";
import { ErrorState, LoadingState } from "../components/ui/screen-state";
import { shape } from "../lib/appearance/shape";
import {
  cancelIncomingShare,
  chooseIncomingShareThread,
  getIncomingShare,
  subscribeIncomingShare,
} from "../lib/composer/incoming-share";
import { sharePreview } from "../lib/composer/share-preview";
import { useSideInsets } from "../lib/layout/side-insets";
import { useMobileTokens } from "../lib/native/native";
import { recordMobileShareAction, reportMobileError } from "../lib/platform/monitoring";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

type LeaveAttempt = {
  action: "select" | "close" | "sign_in";
  navigate: () => void;
  releaseChoice?: () => void;
};

const TRANSITION_TIMEOUT_MS = 2_000;

export default function ShareRoute() {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const share = useSyncExternalStore(subscribeIncomingShare, getIncomingShare);
  const leaving = useRef(false);
  const [attempt, setAttempt] = useState<LeaveAttempt | null>(null);
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const sides = useSideInsets();
  const { t } = useLingui();
  const allowRemoval = usePreventRemove(!attempt, ({ data, repeat }) => {
    const payload = data.action.payload;
    // Authentication temporarily replaces the picker; sign-in returns here with the share.
    if (payload && "name" in payload && payload.name === "sign-in") {
      leave({ action: "sign_in", navigate: repeat });
      return;
    }
    close();
  });
  const leave = (next: LeaveAttempt) => {
    if (leaving.current) return;
    leaving.current = true;
    setAttempt(next);
    allowRemoval();
  };
  // The prevention registry is React state too: same-tick navigation still sees the guard.
  useEffect(() => {
    if (!attempt) return;
    recordMobileShareAction(attempt.action);
    attempt.navigate();
  }, [attempt]);
  useTimeout(
    () => {
      // The picker can still be mounted when the destination already owns focus.
      if (!attempt || !navigation.isFocused()) return;
      attempt.releaseChoice?.();
      leaving.current = false;
      setAttempt(null);
      reportMobileError(new Error("Share picker navigation did not complete"), "mobile.share", {
        screen: "share",
        action: attempt.action,
      });
    },
    attempt && focused ? TRANSITION_TIMEOUT_MS : null,
    attempt,
  );
  const close = () => {
    if (leaving.current) return;
    cancelIncomingShare();
    leave({
      action: "close",
      navigate: () => {
        const stack = navigation.getState();
        if (!stack) return;
        // Dismiss just this picker. A screen underneath may have an unsaved draft.
        const action = stack.index > 0 ? StackActions.pop() : StackActions.replace("index");
        navigation.dispatch({ ...action, target: stack.key });
      },
    });
  };
  const closeOnce = useEffectEvent(close);

  useEffect(() => {
    if (!share && focused) closeOnce();
  }, [share, focused]);

  // The Chief of Staff is the only conversation, so a share goes straight to it.
  const bots = useScreenQuery(rpcQuery("bots/list"), { enabled: focused && Boolean(share) });
  const chiefId = bots.isSuccess ? bots.data[0]?.id : undefined;
  const open = (botId: string) => {
    if (leaving.current) return;
    const releaseChoice = chooseIncomingShareThread(botId);
    if (!releaseChoice) return;
    leave({
      action: "select",
      releaseChoice,
      navigate: () => {
        const stack = navigation.getState();
        if (!stack) return;
        const action =
          stack.routes[stack.index - 1]?.name === "index"
            ? StackActions.pop()
            : StackActions.replace("index");
        navigation.dispatch({ ...action, target: stack.key });
      },
    });
  };
  const openOnce = useEffectEvent(open);
  useEffect(() => {
    if (share && bots.isFetchedAfterMount && chiefId && focused) openOnce(chiefId);
  }, [share, bots.isFetchedAfterMount, chiefId, focused]);
  const preview = share ? sharePreview(share) : null;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: tokens.background,
        paddingTop: insets.top + 8,
        ...sides,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          marginHorizontal: shape.row.paddingHorizontal,
          marginBottom: 16,
        }}
      >
        <GlassIconButton
          testID="share-close"
          accessibilityLabel={t`Close`}
          ios="xmark"
          android="close"
          onPress={close}
        />
        <Text
          accessibilityRole="header"
          style={{ ...typeScale.headline, color: tokens.foreground, flexShrink: 1 }}
        >
          {t`Share to`}
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}>
        {preview ? (
          <View
            style={{
              ...shape.card,
              marginHorizontal: shape.row.paddingHorizontal,
              padding: 16,
              gap: 12,
              backgroundColor: tokens.card,
            }}
          >
            {preview.text ? (
              <Text numberOfLines={3} style={{ ...typeScale.body, color: tokens.foreground }}>
                {preview.text}
              </Text>
            ) : null}
            {preview.images.length ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {preview.images.map((file, index) => (
                  <Image
                    key={`${file.uri}:${index}`}
                    source={{ uri: file.uri }}
                    style={{
                      ...shape.option,
                      width: 64,
                      aspectRatio: 1,
                      flexShrink: 1,
                      backgroundColor: tokens.muted,
                    }}
                  />
                ))}
                {preview.extraImages ? (
                  <Text style={{ ...typeScale.label, color: tokens.mutedForeground }}>
                    +{preview.extraImages}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {preview.fileCount ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <RowTile symbol={{ ios: "doc", android: "document-outline" }} />
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{ ...typeScale.body, flex: 1, color: tokens.foreground }}
                >
                  {preview.fileName ?? t`${ph({ count: preview.fileCount })} files`}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {share && bots.isFetchedAfterMount && !chiefId && !bots.isFetching ? (
          <ErrorState
            inline
            message={t`Could not open the chat`}
            onRetry={() => void bots.refetch({ cancelRefetch: false })}
          />
        ) : (
          <LoadingState inline />
        )}
      </ScrollView>
    </View>
  );
}
