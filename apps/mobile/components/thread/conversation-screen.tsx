import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { isRetryableError } from "@rakazo/core";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { currentApiBase, selectedSpaceId } from "../../lib/api/api";
import {
  currentReadySessionGeneration,
  currentSessionGeneration,
  loadVerifiedScope,
  subscribeSessionGeneration,
} from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { verifiedScope } from "../../lib/api/verified-scope";
import { dimOnPress } from "../../lib/appearance/press";
import { useMobileTokens } from "../../lib/native/native";
import {
  threadRouteSpaceOnFocus,
  threadSpaceRequest,
  threadSpaceSwitchResult,
} from "../../lib/notifications/notification-open";
import { selectSpaceAcrossOrganizations } from "../../lib/spaces/organizations";
import { Thread } from "./thread-screen";

type ConversationOwner = { key: string; generation: number; userId: string; apiBase: string };

/** The account the last conversation confirmed, so one opened later in the same session draws at once. */
let confirmedOwner: ConversationOwner | null = null;
const centered = { flex: 1, alignItems: "center", justifyContent: "center" } as const;

export type ConversationParams = {
  /** The Space a notification or link names; the conversation waits for it to be selected. */
  spaceId?: string | string[];
  messageId?: string;
  threadId?: string;
};

/**
 * The Chief of Staff's conversation once the signed-in person is confirmed, in the Space the
 * route names when it names one.
 */
export function ConversationScreen({
  botId,
  spaceId,
  messageId,
  threadId,
}: { botId: string } & ConversationParams) {
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const ready = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  const [owner, setOwner] = useState<ConversationOwner | null>(() =>
    confirmedOwner?.generation === generation &&
    generation === ready &&
    confirmedOwner.apiBase === currentApiBase()
      ? confirmedOwner
      : null,
  );
  // A failure that may pass asks again after a pause, and tells the person once per session.
  const [verifyAttempt, setVerifyAttempt] = useState(0);
  const [verifyRetry, setVerifyRetry] = useState(false);
  const notifiedFor = useRef<number | null>(null);
  useTimeout(
    () => {
      setVerifyRetry(false);
      setVerifyAttempt((count) => count + 1);
    },
    verifyRetry ? 5_000 : null,
    verifyAttempt,
  );
  useEffect(() => {
    if (generation !== ready) return;
    const apiBase = currentApiBase();
    let cancelled = false;
    void loadVerifiedScope()
      .then((saved) => (saved?.apiBase === apiBase ? saved : verifiedScope()))
      .then((scope) => {
        if (
          !cancelled &&
          scope &&
          generation === currentSessionGeneration() &&
          apiBase === currentApiBase()
        )
          setOwner((current) => {
            const next = {
              key: JSON.stringify([apiBase, scope.userId]),
              generation,
              userId: scope.userId,
              apiBase,
            };
            confirmedOwner = next;
            return current?.key === next.key && current.generation === generation ? current : next;
          });
      })
      .catch((error) => {
        if (cancelled) return;
        if (notifiedFor.current !== generation)
          Alert.alert(t`Could not continue`, errorText(error));
        notifiedFor.current = generation;
        if (isRetryableError(error)) setVerifyRetry(true);
      });
    return () => {
      cancelled = true;
    };
  }, [generation, ready, verifyAttempt]);
  const tokens = useMobileTokens();
  const { t: lt } = useLingui();
  const focused = useIsFocused();
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(() => selectedSpaceId());
  const [switchFailed, setSwitchFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [appliedFocus, setAppliedFocus] = useState(focused);
  // Before paint, so a covered conversation cannot render against a space a newer
  // notification selected.
  const focusSync = threadRouteSpaceOnFocus({
    focused,
    appliedFocus,
    activeSpaceId,
    liveSpaceId: selectedSpaceId(),
    switchFailed,
  });
  if (focusSync.appliedFocus !== appliedFocus) setAppliedFocus(focusSync.appliedFocus);
  if (focusSync.activeSpaceId !== activeSpaceId) setActiveSpaceId(focusSync.activeSpaceId);
  if (focusSync.switchFailed !== switchFailed) setSwitchFailed(focusSync.switchFailed);
  const request = threadSpaceRequest(spaceId, focusSync.activeSpaceId);

  useEffect(() => {
    if (!focused) return;
    const next = threadSpaceRequest(spaceId, activeSpaceId);
    if (next.action === "show") {
      setSwitchFailed(false);
      return;
    }
    if (next.action === "unavailable") {
      setSwitchFailed(true);
      return;
    }
    let cancelled = false;
    setSwitchFailed(false);
    const requestedSpaceId = next.spaceId;
    void selectSpaceAcrossOrganizations(requestedSpaceId).then((switched) => {
      if (cancelled) return;
      // selectSpace commits the id before it resolves; a failed write rolls it back.
      if (threadSpaceSwitchResult(requestedSpaceId, switched, selectedSpaceId()) === "ready") {
        setActiveSpaceId(requestedSpaceId);
        return;
      }
      setSwitchFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSpaceId, focused, spaceId, attempt]);

  if (request.action === "show" && !focusSync.switchFailed) {
    const ownerConfirmed = owner?.generation === generation;
    return (
      <View style={{ flex: 1, backgroundColor: tokens.background }}>
        {!ownerConfirmed ? (
          <View style={centered}>
            <ActivityIndicator accessibilityLabel={lt`Loading…`} color={tokens.mutedForeground} />
          </View>
        ) : null}
        <View style={{ flex: 1, display: ownerConfirmed ? "flex" : "none" }}>
          {owner ? (
            <Thread
              key={owner.key}
              botId={botId}
              messageId={messageId}
              threadId={threadId}
              sessionEpoch={ready}
              userId={owner.userId}
            />
          ) : null}
        </View>
      </View>
    );
  }
  return (
    <View style={[centered, { backgroundColor: tokens.background }]}>
      {request.action === "switch" && !focusSync.switchFailed ? (
        <ActivityIndicator accessibilityLabel={lt`Loading…`} color={tokens.mutedForeground} />
      ) : (
        <View style={{ alignItems: "center", gap: 12 }}>
          <Text style={{ color: tokens.foreground, fontSize: 16 }}>
            {lt`Could not switch spaces`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setAttempt((count) => count + 1)}
            style={dimOnPress({ minHeight: 44, justifyContent: "center" })}
          >
            <Text style={{ color: tokens.foreground, fontSize: 16 }}>{lt`Try again.`}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
