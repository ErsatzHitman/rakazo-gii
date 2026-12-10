import { chatSnoozed } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Redirect,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { HomeNavigation } from "../components/navigation/home-navigation";
import { ChiefErrorState } from "../components/thread/chief-error-state";
import type { ConversationParams } from "../components/thread/conversation-screen";
import { ConversationScreen } from "../components/thread/conversation-screen";
import { selectedSpaceId, subscribeSpaceSelection } from "../lib/api/api";
import { useRosterSignals } from "../lib/api/roster-signals";
import {
  currentReadySessionGeneration,
  currentSessionGeneration,
  loadSessionToken,
  subscribeSessionGeneration,
} from "../lib/api/session";
import { signOut } from "../lib/auth/api-auth";
import { explicitSignInRoute } from "../lib/auth/auth-routing";
import { offerPasskeyOnce } from "../lib/auth/passkey";
import { hasSignedInBefore, rememberSignedIn } from "../lib/auth/returning-user";
import { offerSelfHostedSupportOnce } from "../lib/billing/self-hosted-support";
import { useChief } from "../lib/chief/use-chief";
import { native } from "../lib/native/native";
import { forgetAppBadge, syncInboxAppBadge, unreadChatCount } from "../lib/notifications/app-badge";
import { registerPushToken } from "../lib/notifications/push";
import { subscribeAppState } from "../lib/platform/app-foreground";
import { askForReviewIfDue } from "../lib/platform/store-review";
import { organizationSwitchEpoch, subscribeOrganizationSwitch } from "../lib/spaces/organizations";
import { loadSavedChief } from "../lib/thread/saved-chats";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

/** The app opens straight into the Chief of Staff's conversation. */
export default function HomeRoute() {
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const ready = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  const organizationEpoch = useSyncExternalStore(
    subscribeOrganizationSwitch,
    organizationSwitchEpoch,
  );
  return <Home key={`${generation}:${ready}:${organizationEpoch}`} />;
}

function Home() {
  const isFocused = useIsFocused();
  const router = useRouter();
  const params = useLocalSearchParams<ConversationParams>();
  const {
    chief,
    setChief,
    me,
    setMe,
    loading,
    refreshing,
    loadFailure,
    creatingChief,
    spaces,
    badgeLoad,
    loaded,
    load,
    refresh,
  } = useChief();
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [returningUser, setReturningUser] = useState(false);
  const userId = me?.userId;

  // Only while the conversation is in front, so the offer waits until signup setup is done.
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let active = true;
      // One prompt per visit: the passkey offer, then the support offer, then the store rating.
      void bestEffort(
        "home prompts",
        (async () => {
          if (await offerPasskeyOnce(userId, () => active)) return;
          if (await offerSelfHostedSupportOnce(() => active)) return;
          await askForReviewIfDue(() => active);
        })(),
      );
      return () => {
        active = false;
      };
    }, [userId]),
  );

  useEffect(
    () =>
      subscribeAppState((state) => {
        if (state === "active") forgetAppBadge();
      }),
    [],
  );

  useEffect(() => {
    void Promise.all([loadSessionToken(), hasSignedInBefore()]).then(([token, before]) => {
      // Sessions saved before this mark existed are recorded on their first open.
      if (token) void rememberSignedIn();
      setHasSession(Boolean(token));
      setReturningUser(before);
      setSessionLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!hasSession) return;
    void registerPushToken().catch(() => undefined);
  }, [hasSession]);

  // Show the conversation saved on this device until the first live load replaces it.
  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    void loadSavedChief().then((saved) => {
      if (cancelled || !saved || loaded.current) return;
      setChief(saved.bot);
      setMe(saved.me);
    });
    return () => {
      cancelled = true;
    };
  }, [hasSession]);

  useRosterSignals(load, hasSession && isFocused);

  // Another Space has its own Chief of Staff: forget this one and read the new Space's.
  const selection = useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId);
  const shownSelection = useRef(selection);
  useEffect(() => {
    const before = shownSelection.current;
    shownSelection.current = selection;
    if (!hasSession || !before || before === selection) return;
    // A Space the route named is applied once: choosing another Space must not switch back to it.
    if (typeof params.spaceId === "string" && params.spaceId !== selection)
      router.setParams({ spaceId: undefined, messageId: undefined, threadId: undefined });
    setChief(null);
    void load();
  }, [selection]);

  // The icon counts the Chiefs of Staff with unread replies in every Space, unless snoozed.
  const now = Date.now();
  const unread = unreadChatCount(
    [
      chief,
      ...spaces
        .filter((space) => space.id !== chief?.spaceId)
        .map((space) => space.bots.find((bot) => !bot.parentBotId)),
    ].flatMap((bot) => (bot && !chatSnoozed(bot, now) ? [{ bots: [bot], groups: [] }] : [])),
  );
  useEffect(() => {
    if (!chief || badgeLoad === null) return;
    void syncInboxAppBadge(unread, badgeLoad.generation);
  }, [chief, unread, badgeLoad]);

  // Held from the tap, so a second tap while the unsent-message check runs starts nothing.
  const signingInAgain = useRef(false);
  const signInAgain = useCallback(async () => {
    if (signingInAgain.current) return;
    signingInAgain.current = true;
    try {
      // Signing out deletes the unsent queue, which an expired session is most likely to hold.
      if (!(await confirmUnsentSendLoss("sign-out"))) return;
      // A rejected session cannot sign out on the server; clearing it here is what matters.
      await signOut().catch(() => undefined);
      router.replace("/sign-in");
    } finally {
      signingInAgain.current = false;
    }
  }, [router]);

  let content: ReactNode;
  if (!sessionLoaded) {
    content = <Centered />;
  } else if (!hasSession) {
    content = <Redirect href={returningUser ? explicitSignInRoute : "/sign-in"} />;
  } else if (chief) {
    content = (
      <ConversationScreen
        key={chief.id}
        botId={chief.id}
        spaceId={params.spaceId}
        messageId={params.messageId}
        threadId={params.threadId}
      />
    );
  } else if (loadFailure && !creatingChief) {
    content = (
      <ChiefErrorState
        kind={loadFailure.kind}
        message={loadFailure.message}
        loading={loading || refreshing}
        onRetry={() => void refresh()}
        onSignIn={() => void signInAgain()}
      />
    );
  } else {
    content = <Centered />;
  }
  return (
    <>
      <HomeNavigation signedIn={hasSession} chief={chief} />
      {content}
    </>
  );
}

function Centered() {
  return (
    <View style={styles.centered}>
      <ActivityIndicator color={native.secondaryLabel} />
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
});
