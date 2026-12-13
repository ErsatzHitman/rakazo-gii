import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { currentToolPanel } from "@rakazo/chat-ui/tool-activity";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  activeThreadRuns,
  buildComposerMentionOptions,
  isRunWorking,
  liveActivityLine,
  liveMessageComposing,
  messageAuthorName,
  newClientId,
  newestPageCards,
  displayName as safeDisplayName,
  workingRoutineName,
} from "@rakazo/core";
import { cronLabels } from "@rakazo/i18n/cron";
import { typeScale } from "@rakazo/ui-tokens";
import { useFocusEffect, useIsFocused, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useContext, useMemo, useRef, useState } from "react";
import { Alert, I18nManager, Platform, Text, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardContext } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLiveStream } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { CallKeyboardContext } from "../../lib/calls/call-keyboard-context";
import { useCallSession } from "../../lib/calls/call-session";
import { composerDraftScope } from "../../lib/composer/composer-draft";
import { useComposerModel } from "../../lib/composer/composer-model";
import { useUiLocale } from "../../lib/i18n/i18n";
import { readableGutters } from "../../lib/layout/adaptive-layout";
import { useContentBottomInset } from "../../lib/layout/content-bottom-inset";
import { usePaneWidth } from "../../lib/layout/pane-layout";
import { NewestPageCards } from "../../lib/pages/page-card";
import { useChatOnScreen } from "../../lib/pages/page-card-detail";
import { useDeviceCalendar } from "../../lib/personal-calendar/use-device-calendar";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import {
  THREAD_HEADER_PILL_BOTTOM_INSET,
  threadColumnPadding,
  threadHeaderClearance,
  threadHeaderFloats,
} from "../../lib/thread/scroll/thread-edges";
import { useThreadKeyboard } from "../../lib/thread/scroll/thread-keyboard";
import { threadKeyboardVerticalOffset } from "../../lib/thread/scroll/thread-keyboard-offset";
import { useThreadListScroll } from "../../lib/thread/scroll/thread-list-scroll";
import {
  isOwnThreadMessage,
  latestArrivalMessage,
  latestThreadRowKey,
} from "../../lib/thread/scroll/thread-scroll";
import {
  useIncomingShareImport,
  useThreadAttachments,
} from "../../lib/thread/send/thread-attachments";
import { useThreadFeedback } from "../../lib/thread/send/thread-feedback";
import { useThreadSend } from "../../lib/thread/send/thread-send";
import { useThreadBots } from "../../lib/thread/thread-bots";
import { useThreadFocus } from "../../lib/thread/thread-focus";
import { useThreadSnapshot } from "../../lib/thread/thread-history";
import { useThreadMentionCatalog } from "../../lib/thread/thread-mention-catalog";
import { botDisplayName } from "../../lib/thread/thread-message-text";
import { useThreadPaging } from "../../lib/thread/thread-paging";
import { useThreadRead } from "../../lib/thread/thread-read";
import { useThreadSelection } from "../../lib/thread/thread-selection";
import { useThreadSync } from "../../lib/thread/thread-sync";
import { useThreadTranscript } from "../../lib/thread/thread-transcript";
import {
  useAutoSpeakReply,
  useSpeakMessages,
  useThreadVoiceCall,
} from "../../lib/thread/thread-voice";
import { liveEndRunError } from "../../lib/thread/thread-window";
import { BotAvatar } from "../bots/bot-avatar";
import { BotHalo } from "../bots/bot-halo";
import { RunErrorSheet } from "../cards/run-error-sheet";
import { ThreadComposer } from "../composer/thread-composer";
import { SelectTextSheet } from "../messages/select-text-sheet";
import { FailedSendBubble } from "./failed-send-bubble";
import { QuoteSheet } from "./quote-sheet";
import { SelectionBar } from "./selection-bar";
import { ThreadComposerDock } from "./thread-composer-dock";
import { ThreadEdgeFade } from "./thread-edge-fade";
import { ThreadErrorNotice, ThreadFetchErrorNotice } from "./thread-error-notice";
import { useThreadHeader } from "./thread-header";
import { LoadEarlierButton, ThreadWorkingFooter } from "./thread-list-controls";
import { ThreadMessageList } from "./thread-message-list";
import { useLatestRowActions, useThreadRows } from "./thread-rows";
import { useThreadRunError } from "./thread-run-error";

const noAgentSkills: AgentSkillCatalogEntry[] = [];

/**
 * The chat screen. Hook order is effect order: the snapshot, scroll, sync and send hooks run their
 * effects at the positions the screen ran them before they were split out.
 */
export function Thread({
  botId,
  messageId,
  threadId: requestedThreadId,
  sessionEpoch,
  userId,
}: {
  botId: string;
  /** A search or link jump to one message. */
  messageId?: string;
  /** The thread a notification named, before the conversation's own snapshot arrives. */
  threadId?: string;
  sessionEpoch: number;
  userId: string;
}) {
  useChatOnScreen();
  const tokens = mobileTokens();
  const { t } = useLingui();
  const locale = useUiLocale();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const router = useRouter();
  const paneWidth = usePaneWidth();
  const nativeHeaderHeight = useHeaderHeight();
  const headerHeight = threadHeaderFloats() ? nativeHeaderHeight : 0;
  const headerClearance = threadHeaderClearance(headerHeight);
  const insets = useSafeAreaInsets();
  // An unfolded or tablet window keeps messages and the composer in a centred reading column.
  const columnInsets = readableGutters(paneWidth, insets);
  const columnWidth = paneWidth - columnInsets.left - columnInsets.right;
  const columnPadding = useMemo(
    () => threadColumnPadding(columnInsets, I18nManager.isRTL),
    [columnInsets.left, columnInsets.right],
  );
  useLiveStream(focused);
  const call = useCallSession();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  const _contentBottomInset = useContentBottomInset();
  const onCall = Boolean(botId) && call?.botId === botId;
  useDeviceCalendar(botId, focused && !onCall);
  // The dock bounds the Android viewport and overlays the iOS list.
  const [overlayInset, setOverlayInset] = useState(0);
  const keyboard = useThreadKeyboard();
  const avoidKeyboard = !rootAvoidsKeyboard && keyboard.avoiding;
  const isAndroid = Platform.OS === "android";
  const {
    reanimated: { height: keyboardHeight },
  } = useKeyboardContext();
  // The Android thread runs to the edge of the window in both layouts. Use the IME
  // inset directly so a stale measurement of the header can't put the dock under it.
  const androidKeyboardPadding = useAnimatedStyle(() => ({
    paddingBottom: isAndroid && avoidKeyboard ? -keyboardHeight.value : 0,
  }));
  const activeBotId = useRef(botId);
  activeBotId.current = botId;
  const {
    threadKey,
    activeThreadId,
    readVisit,
    readVisibleTarget,
    readBoundary,
    setReadBoundary,
    markedUnreadMessageId,
    markUnreadFrom,
    markReadIfVisible,
  } = useThreadRead({ botId, focused });
  const markCaughtUp = () => setReadBoundary({ visit: readVisit.current.visit, seq: null });
  const artifactTarget: MobileArtifactTarget = { botId };
  // Refresh chat preferences and model availability on focus and when the app returns.
  const uploadConfig = useScreenQuery(rpcQuery("me")).data;
  const history = useThreadSnapshot(uploadConfig?.chatPreferences?.streamReplies);
  const { snap, composingBots, showingSaved } = history;
  const needsModel = uploadConfig?.needsModel;

  const { bots, botsRef, rosterLoaded, refreshBots } = useThreadBots({ botId, activeBotId });
  const {
    routines: mentionRoutines,
    connectors: mentionConnectors,
    onMentionRequested,
  } = useThreadMentionCatalog(
    JSON.stringify([userId, sessionEpoch, botId, requestedThreadId]),
    bots,
  );
  const draftScope = useMemo(() => composerDraftScope(userId, botId), [userId, botId]);
  const attachments = useThreadAttachments({ botId, uploadConfig, draftScope });
  const echoed = useMemo(
    () =>
      snap && snap.botId === threadKey
        ? new Set(
            snap.messages.flatMap((message) =>
              message.role === "user" && message.seq !== undefined ? [message.seq] : [],
            ),
          )
        : undefined,
    [snap, threadKey],
  );
  const feedback = useThreadFeedback(threadKey, newClientId, echoed);
  const { error, setError } = feedback;
  const [selectableText, setSelectableText] = useState<string | null>(null);
  const transcript = useThreadTranscript(snap?.messages);
  const { reactionView, peerTranscript, setExpandedPeerMarkers } = transcript;
  const visibleMessages = transcript.visibleMessages;
  const selection = useThreadSelection({ threadKey, focused, messages: visibleMessages });
  const newestPages = useMemo(() => newestPageCards(visibleMessages), [visibleMessages]);
  const latestMessage = latestArrivalMessage(reactionView.visibleMessages, peerTranscript.markerOf);
  // Mentions offer routines and connected apps; the Chief of Staff is the only bot to talk to.
  const composerMentionTargets = useMemo(
    () =>
      buildComposerMentionOptions({
        query: "",
        bots: [],
        groups: [],
        routines: mentionRoutines,
        connectors: mentionConnectors,
        cronLabels: cronLabels(locale),
      }),
    [locale, mentionConnectors, mentionRoutines],
  );
  const currentBot = rosterLoaded ? bots.find((bot) => bot.id === botId) : undefined;
  // Until the conversation's own read arrives, the bot as the last load saved it.
  const composerModel = useComposerModel(botId, uploadConfig);
  const titleBot = currentBot;
  const titleName = currentBot?.name;
  const displayName = safeDisplayName(titleName, t`Chief of Staff`);
  const composerPrompt = t`Message ${ph({ name: displayName })}`;
  const notificationThreadId = snap?.threadId ?? requestedThreadId ?? currentBot?.threadId;
  activeThreadId.current = notificationThreadId;
  const currentBotStatus =
    snap && (!showingSaved || error)
      ? snap.run?.status
      : (titleBot?.threadStatus ?? snap?.run?.status);
  // Live writing and visible tool panels supply their own progress.
  const hasLiveProgress = visibleMessages.some(
    (message) =>
      message.id.startsWith("progress:") &&
      (liveMessageComposing(message.blocks) || currentToolPanel(message)),
  );
  const activityLine = liveActivityLine(snap?.messages ?? []);
  const replying =
    snap?.botId === botId &&
    activeThreadRuns(snap).some((run) =>
      ACTIVE_RUN_STATUSES.some((active) => active === run.status),
    );
  const workingRoutine = workingRoutineName(activeThreadRuns(snap));
  const stopReply = useSave({
    save: (stoppedBotId: string, send) => send("threads/stop", { botId: stoppedBotId }),
    onFailed: (failure) => Alert.alert(t`Could not stop`, errorText(failure, t`Try again.`)),
  });

  const speakFinishedReplyRef = useAutoSpeakReply({
    botId,
    currentBot,
    snap,
    showingSaved,
  });

  const agentSkills: AgentSkillCatalogEntry[] =
    useScreenQuery(rpcQuery("agentSkills/list"), { onForeground: false }).data ?? noAgentSkills;

  const scroll = useThreadListScroll({
    history,
    threadKey,
    botId,
    anchor: headerClearance.anchor,
    visibleBottomInset: overlayInset,
    latestRowKey: latestThreadRowKey(
      latestMessage?.id ?? null,
      feedback.unsentSends.map((attempt) => attempt.clientNonce),
      isOwnThreadMessage(latestMessage, userId),
    ),
  });

  useThreadHeader({
    botId,
    titleBot,
    titleName,
    currentBotStatus,
    composingBots,
  });

  useThreadFocus({
    botId,
    notificationThreadId,
    refreshBots,
    markReadIfVisible,
    speakFinishedReplyRef,
  });

  const { isCurrentTarget, refresh, applyMessageJump, showLatest } = useThreadSync({
    history,
    scroll,
    botId,
    messageId,
    foreground,
    focused,
    sessionEpoch,
    userId,
    activeBotId,
    readVisibleTarget,
    setExpandedPeerMarkers,
    setError,
    onRefreshed: feedback.refreshed,
    refreshBots,
    markReadIfVisible,
  });

  const paging = useThreadPaging({
    history,
    scroll,
    botId,
    visibleMessages,
    anchor: headerClearance.anchor,
    setError,
    showLatest,
  });

  const composer = useThreadSend({
    botId,
    threadKey,
    history,
    scroll,
    feedback,
    attachments,
    botsRef,
    activeBotId,
    isCurrentTarget,
    refresh,
    showLatest,
    markCaughtUp,
  });
  const { replyTarget, setReplyTarget, replyQuote, setReplyQuote, quoteTarget, setQuoteTarget } =
    composer;
  // A reply tapped on one of this chat's pages, full screen, lands in the composer unsent.
  useFocusEffect(composer.receivePageReply);
  useIncomingShareImport({
    attachments,
    composerRef: composer.composerRef,
    focused,
    threadKey,
    uploadConfig,
  });

  const openBot = useCallback(
    (id: string, botName: string) =>
      router.push({ pathname: "/bot-profile", params: { botId: id, name: botName } }),
    [router],
  );

  const openComputer = useCallback(
    (id: string, botName: string) =>
      router.push({ pathname: "/computer", params: { botId: id, name: botName } }),
    [router],
  );

  const speak = useSpeakMessages({
    visibleMessages,
    botId,
    members: snap?.members,
    displayName,
    bots,
  });

  const { startVoiceCall } = useThreadVoiceCall({ botId, displayName, bots });

  const { runError, normalizedRunError, runErrorAction, retry, detailsOpen, setDetailsOpen } =
    useThreadRunError(snap?.run, { botId, userId, isCurrentTarget });

  // Event actions read the latest committed screen state without invalidating settled rows.
  const rowActions = useLatestRowActions({
    helperToggle: scroll.helperToggle,
    reply: (message) => {
      setReplyTarget(message);
      setReplyQuote(null);
    },
    quote: setQuoteTarget,
    select: setSelectableText,
    startSelection: selection.start,
    toggleSelection: selection.toggle,
    speak,
    react: composer.react,
    markUnread: markUnreadFrom,
    answer: composer.answer,
    openBot,
    openComputer,
    // A chat attachment opens the version it was sent with, not the newest.
    previewFile: (artifactId) =>
      router.push({ pathname: "/artifact", params: { artifactId, exact: "1" } }),
    previewImage: (target, gallery) =>
      router.push({
        pathname: "/image",
        params: {
          artifactId: target.artifactId,
          name: target.name,
          mimeType: target.mimeType,
          botId,
          ...(gallery
            ? {
                gallery: JSON.stringify(
                  gallery.map(({ artifactId: id, name, mimeType }) => ({ id, name, mimeType })),
                ),
              }
            : {}),
        },
      }),
    jump: (messageId) => {
      void applyMessageJump({
        botId,
        messageId: reactionView.foldedInto.get(messageId) ?? messageId,
      }).catch(() => undefined);
    },
    dismissChoice: transcript.dismissChoice,
    layout: scroll.layoutJumpRow,
  });

  const { liveItems, renderMessageRow, renderItem } = useThreadRows({
    snap,
    latestMessage,
    live: focused && !showingSaved && !scroll.showPinnedPage && !scroll.state.detached,
    userId,
    transcript,
    rowActions,
    botId,
    onCall,
    displayName,
    bots,
    currentBot,
    currentBotStatus,
    columnWidth,
    readSeq: readBoundary?.visit === readVisit.current.visit ? readBoundary.seq : null,
    markedUnreadMessageId,
    highlightedMessageId: scroll.highlightedMessageId,
    selectedIds: selection.ids,
  });

  const workingBots =
    titleBot && isRunWorking(currentBotStatus) && !hasLiveProgress
      ? [
          {
            id: titleBot.id,
            name: titleBot.name,
            color: titleBot.color,
            avatarSet: titleBot.avatarSet,
            status: currentBotStatus,
          },
        ]
      : [];
  const workingFooter = (
    <ThreadWorkingFooter
      bots={workingBots.map((bot) => ({
        ...bot,
        composing: composingBots.split(",").includes(bot.id),
      }))}
      atBottom={!scroll.state.detached}
      tool={Boolean(activityLine)}
      label={
        activityLine ??
        (workingRoutine ? t`Running ${ph({ name: workingRoutine })}…` : t`Thinking…`)
      }
    />
  );

  const loadEarlierControl =
    snap?.olderCursor != null ? (
      <LoadEarlierButton
        loading={paging.loadingOlder}
        onPress={() => void paging.loadOlderMessages()}
      />
    ) : null;

  const failedSendBubbles = feedback.unsentSends.map((attempt) => (
    <FailedSendBubble
      key={attempt.clientNonce}
      attempt={attempt}
      needsModel={needsModel}
      onRetry={() => composer.retry(attempt)}
      onDelete={() => feedback.discard(attempt)}
    />
  ));

  // Fetch failures stay visible at either paging edge; provider recovery belongs to the live end.
  const visibleRunError = liveEndRunError(normalizedRunError, scroll.pinnedNewerCursor);
  const errorNotice = (
    <ThreadErrorNotice
      error={null}
      summary={visibleRunError?.summary ?? null}
      resetAt={visibleRunError?.resetAt}
      onDetails={() => setDetailsOpen(true)}
      action={visibleRunError ? runErrorAction : null}
      retry={visibleRunError ? retry : null}
    />
  );
  const [emptyLayout, setEmptyLayout] = useState<"full" | "compact" | "hidden">("full");
  const emptyThread =
    snap?.botId === botId &&
    !showingSaved &&
    snap.messages.length === 0 &&
    snap.olderCursor == null &&
    !messageId &&
    !scroll.showPinnedPage &&
    !replying &&
    !isRunWorking(currentBotStatus) &&
    !error &&
    !visibleRunError &&
    failedSendBubbles.length === 0;

  return (
    <Animated.View style={[{ flex: 1 }, androidKeyboardPadding]}>
      <KeyboardAvoidingView
        enabled={!isAndroid && avoidKeyboard}
        // Padding always settles to zero. "height" stays shrunk when the keyboard hides without
        // move frames, such as when a pushed screen closes with its own keyboard up.
        behavior="padding"
        keyboardVerticalOffset={threadKeyboardVerticalOffset({
          os: Platform.OS,
          floatingHeader: threadHeaderFloats(),
          nativeHeaderHeight,
        })}
        style={{ flex: 1, backgroundColor: tokens.background }}
      >
        {/* Keep the tools against the keyboard even when landscape leaves almost no height. */}
        <View style={{ flex: 1, justifyContent: isAndroid ? "flex-end" : "flex-start" }}>
          <NewestPageCards.Provider value={newestPages}>
            <ThreadMessageList
              scroll={scroll}
              pinnedListHandlers={paging.pinnedListHandlers}
              threadKey={threadKey}
              headerClearance={headerClearance}
              bottomInset={overlayInset}
              columnPadding={columnPadding}
              visibleMessages={visibleMessages}
              liveItems={liveItems}
              renderItem={renderItem}
              renderMessageRow={renderMessageRow}
              loadEarlierControl={loadEarlierControl}
              failedSendBubbles={failedSendBubbles}
              errorNotice={errorNotice}
              workingFooter={workingFooter}
              loadingNewer={paging.loadingNewer}
              showLatest={showLatest}
            >
              {emptyThread ? (
                <View
                  pointerEvents="none"
                  onLayout={({
                    nativeEvent: {
                      layout: { height },
                    },
                  }) => {
                    // The keyboard can leave less than two lines on a landscape phone.
                    setEmptyLayout(height < 80 ? "hidden" : height < 208 ? "compact" : "full");
                  }}
                  style={{
                    position: "absolute",
                    top: headerClearance.padding,
                    bottom: overlayInset,
                    start: 0,
                    end: 0,
                    ...columnPadding,
                    justifyContent: "center",
                    alignItems: "center",
                    overflow: "hidden",
                  }}
                >
                  {titleBot && emptyLayout === "full" ? (
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      style={{ marginBottom: 20 }}
                    >
                      <BotHalo color={titleBot.color} size={56}>
                        <BotAvatar
                          identity={titleBot.id}
                          color={titleBot.color}
                          avatarSet={titleBot.avatarSet}
                          size={56}
                        />
                      </BotHalo>
                    </View>
                  ) : null}
                  {emptyLayout !== "hidden" ? (
                    <Text
                      accessibilityRole="header"
                      style={{
                        ...(emptyLayout === "full" ? typeScale.title : typeScale.headline),
                        color: tokens.foreground,
                        textAlign: "center",
                      }}
                    >
                      {t`Start a conversation`}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </ThreadMessageList>
          </NewestPageCards.Provider>
          {headerHeight > 0 ? (
            // Ends halfway down the floating header's 44pt pills.
            <ThreadEdgeFade
              edge="top"
              style={{ height: headerHeight - THREAD_HEADER_PILL_BOTTOM_INSET - 22 }}
            />
          ) : null}
          <ThreadComposerDock
            headerHeight={headerHeight}
            keyboardProgress={keyboard.progress}
            columnPadding={columnPadding}
            notice={
              <ThreadFetchErrorNotice
                error={error}
                showingSaved={showingSaved}
                onRetry={async () => {
                  try {
                    await refresh();
                  } catch (failure) {
                    if (history.snapRef.current === snap) setError(errorText(failure));
                  }
                }}
              />
            }
            onHeight={setOverlayInset}
            replyTarget={replyTarget}
            replyAuthor={messageAuthorName(
              replyTarget ?? {},
              userId,
              (replyBotId) => botDisplayName(snap?.members, bots, replyBotId) ?? displayName,
              { you: t`You`, bot: t`Bot` },
            )}
            replyQuote={replyQuote}
            threadTarget={artifactTarget}
            onDismissReply={() => {
              setReplyTarget(null);
              setReplyQuote(null);
            }}
            attachmentNotice={attachments.attachmentNotice}
            attachments={attachments.activePendingAttachments}
            selectionBar={
              selection.ids ? (
                <SelectionBar
                  count={selection.count}
                  onCancel={selection.cancel}
                  onCopy={() => void selection.copy()}
                />
              ) : undefined
            }
            onRemoveAttachment={(id) =>
              attachments.setPendingAttachments((current) =>
                current.filter((item) => item.id !== id),
              )
            }
          >
            <ThreadComposer
              key={threadKey}
              ref={composer.composerRef}
              draftScope={draftScope}
              agentSkills={agentSkills}
              composerMentionTargets={composerMentionTargets}
              onMentionRequested={onMentionRequested}
              composerPrompt={composerPrompt}
              replyTargetId={replyTarget?.id}
              replyQuote={replyQuote}
              attachmentIds={attachments.activePendingAttachments.map(
                (attachment) => attachment.id,
              )}
              botId={botId}
              onCall={onCall}
              sending={attachments.shareImporting}
              attachActions={attachments.attachActions}
              attachFrom={attachments.attachFrom}
              send={composer.send}
              startVoiceCall={startVoiceCall}
              stop={
                botId && replying
                  ? { onPress: () => stopReply.run(botId), pending: stopReply.pending }
                  : undefined
              }
              onSlashAction={composer.runSlashAction}
              onEmptied={composer.composerEmptied}
              model={composerModel}
            />
          </ThreadComposerDock>
        </View>
        {selectableText !== null ? (
          <SelectTextSheet text={selectableText} onClose={() => setSelectableText(null)} />
        ) : null}
        <RunErrorSheet
          details={detailsOpen ? runError : null}
          summary={normalizedRunError?.summary}
          onClose={() => setDetailsOpen(false)}
          action={runErrorAction}
        />
        {quoteTarget ? (
          <QuoteSheet
            message={quoteTarget}
            onCancel={() => setQuoteTarget(null)}
            onQuote={(excerpt) => {
              setReplyTarget(quoteTarget);
              setReplyQuote(excerpt);
              setQuoteTarget(null);
            }}
          />
        ) : null}
      </KeyboardAvoidingView>
    </Animated.View>
  );
}
