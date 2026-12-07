import { hasLab } from "@rakazo/contracts";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import type { Ref } from "react";
import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { CallCard } from "../components/call/CallCard";
import { IncomingCall } from "../components/call/IncomingCall";
import { ComputerUpdateProgress } from "../components/computers/ComputerUpdateProgress";
import { PageLoading } from "../components/PageLoading";
import { PageViewHost } from "../components/pages/PageViewHost";
import { authClient } from "../lib/auth/auth";
import { dictationAvailable } from "../lib/calls/dictation";
import { liveCallStart } from "../lib/calls/live/live-availability";
import { toolActivityPreference } from "../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../lib/composer/composer-enter-to-send-pref";
import { PagesProvider, usePagesForChat } from "../lib/pages/pages";
import { desktopBridge } from "../lib/platform/desktop";
import { chatPreferencesQuery, useChatPreferences } from "../lib/preferences/chat-preferences";
import { queryClient, spaceQueries } from "../lib/query/query";
import { createSpaceRpc, selectedSpaceId } from "../lib/query/rpc";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { InboundOriginProvider } from "../lib/routines/inbound-url";
import { useTeaching } from "./shell/bots/use-teaching";
import { ChatColumn } from "./shell/chat/chat-column";
import { ChatHeader } from "./shell/chat/chat-header";
import { Transcript } from "./shell/chat/transcript";
import { useChatRead } from "./shell/chat/use-chat-read";
import { useMessageActions } from "./shell/chat/use-message-actions";
import { useMessageJump } from "./shell/chat/use-message-jump";
import { useReadAloud } from "./shell/chat/use-read-aloud";
import { useThreadState } from "./shell/chat/use-thread-state";
import { useThreadSync } from "./shell/chat/use-thread-sync";
import { useTranscriptView } from "./shell/chat/use-transcript-view";
import { ChatComposerArea } from "./shell/composer/chat-composer-area";
import { useComposerActions } from "./shell/composer/use-composer-actions";
import { useComposerMentions } from "./shell/composer/use-composer-mentions";
import { useComposerModelShortcuts } from "./shell/composer/use-composer-model-shortcuts";
import { ComputerOverlay } from "./shell/computers/computer-overlay";
import { ComputerPanel } from "./shell/computers/computer-panel";
import { useComputerControls, useComputerState } from "./shell/computers/use-computer";
import { HostComputerPrompt } from "./shell/host-computer-prompt";
import { KeyboardShortcutsDialog } from "./shell/keyboard-shortcuts-dialog";
import { ShellDialogs, useShellDialogs } from "./shell/shell-dialogs";
import { AppOverlays, SettingsOverlays } from "./shell/shell-overlays";
import { isApplePlatform } from "./shell/shell-shortcuts";
import { ShellSidePanel } from "./shell/side-panel";
import { ShellSidebar } from "./shell/sidebar/shell-sidebar";
import { BotsSidebarLayout } from "./shell/sidebar/sidebar-layout";
import { SidebarRoster } from "./shell/sidebar/sidebar-roster";
import { useMobileSidebar } from "./shell/sidebar/use-mobile-sidebar";
import { useSidebarExpansion } from "./shell/sidebar/use-sidebar-expansion";
import { useSidebarScroll } from "./shell/sidebar/use-sidebar-scroll";
import { useSidebarSearch } from "./shell/sidebar/use-sidebar-search";
import { useSidebarView } from "./shell/sidebar/use-sidebar-view";
import {
  useSpaceBootstrap,
  useSpaceRoster,
  useSpaceRosterSeed,
} from "./shell/sidebar/use-space-roster";
import { useSpaceEpoch } from "./shell/space-switch";
import { SpecialistPanelProvider } from "./shell/specialists/specialist-panel-context";
import { useSpecialists } from "./shell/specialists/use-specialists";
import { TimezonePrompt, withSavedTimezone } from "./shell/timezone-prompt";
import { useActiveChat } from "./shell/use-active-chat";
import { useBotCall } from "./shell/use-bot-call";
import { useBrowserNotifications } from "./shell/use-browser-notifications";
import { usePaletteActions } from "./shell/use-palette-actions";
import { useReportedUiLocale } from "./shell/use-reported-ui-locale";
import { SPECIALIST_PARAM, useRightPanel, useRightPanelRestore } from "./shell/use-right-panel";
import { useRoutineEditor } from "./shell/use-routine-editor";
import { useRoutineList } from "./shell/use-routine-list";
import { useShellNavigation } from "./shell/use-shell-navigation";
import { useShellReadyMarks } from "./shell/use-shell-ready-marks";
import { useShellSettings } from "./shell/use-shell-settings";
import { useShellShortcutActions } from "./shell/use-shell-shortcut-actions";
import { useShellStatus } from "./shell/use-shell-status";
import { useSpaceActions } from "./shell/use-space-actions";
import { useOpenSpaceChat } from "./shell/use-space-switch";

export function ShellPage() {
  // Reset the Space's shell while keeping the scroll position of the shared roster.
  const spaceEpoch = useSpaceEpoch();
  const sidebarScrollRef = useSidebarScroll();
  return <SpaceShell key={spaceEpoch} sidebarScrollRef={sidebarScrollRef} />;
}

function SpaceShell({ sidebarScrollRef }: { sidebarScrollRef: Ref<HTMLDivElement> }) {
  const { botId } = useParams();
  const [shellSpaceId] = useState(selectedSpaceId);
  const [rpc] = useState(() => createSpaceRpc(shellSpaceId));
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  const { seed, startChat } = useSpaceRosterSeed(userId ?? null, shellSpaceId, botId);
  const {
    navigate,
    navigationRevision,
    overlayRevision,
    alive,
    searchParams,
    setSearchParams,
    searchParamsRef,
    redirectKeepingOverlay,
    overlay,
    setOverlay,
  } = useShellNavigation();
  const queries = spaceQueries(userId ?? null, shellSpaceId);
  const roster = useSpaceRoster({ rpc, seed, redirectKeepingOverlay });
  const {
    bots,
    setBots,
    botsRef,
    spaces,
    setSpaces,
    initialBotsLoaded,
    initialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    refreshBots,
  } = roster;
  const { collapsedSidebarSections, toggleSidebarSection } = useSidebarExpansion(userId);
  const search = useSidebarSearch({ rpc, navigate });
  const { data: me } = useQuery({
    ...chatPreferencesQuery(queries, userId),
    placeholderData: bootstrapMe && bootstrapMe.userId === userId ? bootstrapMe : undefined,
  });
  const chatPreferences = useChatPreferences(me?.chatPreferences);
  const enterToSend = composerEnterToSendPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const thread = useThreadState(chatPreferences.streamReplies);
  const { snapshot } = thread;
  const rightPanel = useRightPanel({ searchParams, setSearchParams });
  const { panel, setPanel, modelFocusRequest, setModelFocusRequest, openSpecialist } = rightPanel;
  const specialistRunId = searchParams.get(SPECIALIST_PARAM);
  const specialists = useSpecialists();
  const specialistPanel = useMemo(
    () => ({
      runIdForCard: (cardMessageId: string) =>
        specialists.find((specialist) => specialist.cardMessageId === cardMessageId)?.runId,
      open: openSpecialist,
    }),
    [specialists, openSpecialist],
  );
  const {
    agentSkills,
    refreshAgentSkills,
    messagingEnabled: messagingSurfaceEnabled,
    messagingProviders,
    memoryProviderConfig,
    voiceStatus,
  } = useShellStatus(queries, Boolean(session.data?.user));
  const { call, callBot, openCall } = useBotCall({
    phoneCallsEnabled: Boolean(bootstrapMe?.phoneCallsEnabled),
    voiceStatus,
    openVoiceSettings: () => openSettings("voice"),
  });
  const { mobileSidebarOpen, setMobileSidebarOpen, swipeHandlers } = useMobileSidebar();
  const isMobileSidebar = useIsMobile();
  const [panelCoversChat, setPanelCoversChat] = useState(false);
  const [panelOverlays, setPanelOverlays] = useState(false);
  const pages = usePagesForChat();
  const sidebar = useSidebarView({
    userId,
    isMobile: isMobileSidebar,
    bootstrapMe,
    spaces,
    bots,
  });
  const { active, activeBotId, userBubble } = useActiveChat({ botId, startChat, bots });
  const computerState = useComputerState({ rpc, panel, activeId: active?.id, activeBotId });
  const { computerOpen, setComputerOpen, commitComputer } = computerState;
  useReportedUiLocale(rpc, bootstrapMe?.locale);
  const dialogs = useShellDialogs();
  const openSpaceChatRef = useRef<(spaceId: string, path: string) => void>(() => {});
  const rosterSignals = useSpaceBootstrap({
    roster,
    thread,
    commitComputer,
    userId,
    shellSpaceId,
    seed,
    startChat,
    botId,
    chat: active ? { botId: active.id } : undefined,
    redirectKeepingOverlay,
    openSpaceChat: openSpaceChatRef,
  });
  const { notifyBrowserForEvent, flushPendingBrowserNotifications } = useBrowserNotifications(
    bots,
    botsRef,
    {
      rpc,
      activeBotId,
      notificationSounds: me?.chatPreferences?.notificationSounds,
      openChat: (alert) => {
        setMobileSidebarOpen(false);
        navigate(`/app/${alert.botId}`);
      },
      meId: userId,
      roster: rosterSignals,
    },
  );
  const { speakingMessageId, speakMessage, callHoldsSpeaker } = useReadAloud({
    active,
    snapshot,
    callBotId: call?.botId,
    activeBotId,
    openVoiceSettings: () => openSettings("voice"),
  });
  const read = useChatRead({ rpc, active, setBots });
  const {
    refreshThread,
    refreshThreadRef,
    refreshActiveThread,
    loadOlder,
    loadingOlder,
    terminalRunReceipts,
  } = useThreadSync({
    rpc,
    queries,
    thread,
    computerState,
    seed,
    active,
    activeBotId,
    botsRef,
    searchParamsRef,
    refreshBots,
    notifyBrowserForEvent,
    markBotReadIfVisible: read.markBotReadIfVisible,
    meId: userId,
  });
  const {
    editorProps: routineEditorProps,
    deleteDialogProps: deleteRoutineDialogProps,
    editingRoutine,
    restoreRoutine,
    editRoutine,
    startRoutine,
    resetRoutineTarget,
    leaveRoutine,
    addSkillRoutine,
  } = useRoutineEditor({
    rpc,
    active,
    activeBotId,
    timezone: bootstrapMe?.timezone,
    inboundOrigin: bootstrapMe?.inboundOrigin,
    setBots,
    refreshThread,
    setPanel,
    messageProviders: messagingProviders,
  });
  // Until this visit's read lands, a bot shows the skills it had last time.
  const activeTaughtSkills = !active
    ? []
    : thread.taughtSkillsBotId === active.id
      ? thread.taughtSkills
      : (queryClient.getQueryData(queries.skills.list.queryKey({ input: { botId: active.id } })) ??
        []);
  const recordingSkill = activeTaughtSkills.find((skill) => skill.status === "recording") ?? null;
  const modelShortcuts = useComposerModelShortcuts({
    botId: active?.id,
    enabled: chatPreferences.composerModelPicker && !recordingSkill,
  });
  const {
    chatPanelOpen,
    toggleChatPanel,
    focusComposer,
    registerQuoteShortcut,
    shortcutsOpen,
    setShortcutsOpen,
    findOpen,
    setFindOpen,
    findInputRef,
  } = useShellShortcutActions({
    botId,
    active,
    navigate,
    setCommandPaletteOpen: dialogs.setCommandPaletteOpen,
    setOverlay,
    panel,
    setPanel,
    panelOverlays,
    computerOpen,
    isMobileSidebar,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    sidebarCollapsed: sidebar.collapsed,
    setSidebarCollapsed: sidebar.setCollapsedPref,
    openSidebarSearch: () => search.setSearchOpen(true),
    modelShortcuts,
    refreshThread,
  });
  const { settingsSpaceId, settingsSpace, openSettings, openSpaceSettings } = useShellSettings({
    overlay,
    setOverlay,
    spaces,
    currentSpaceId: selectedSpaceId() ?? bootstrapMe?.spaceId ?? null,
    initialBotsLoaded,
  });

  const openSpaceChat = useOpenSpaceChat({
    bootstrapSpaceId: bootstrapMe?.spaceId,
    userId,
    navigate,
    navigationRevision,
    overlayRevision,
    closeMobileSidebar: () => setMobileSidebarOpen(false),
    beginSpaceSwitch: roster.beginSpaceSwitch,
  });
  useLayoutEffect(() => {
    openSpaceChatRef.current = openSpaceChat;
  }, [openSpaceChat]);

  const view = useTranscriptView({ snapshot, active, bots, meId: userId });
  const { activeSnapshot, transcript, composerRunning } = view;
  const { composerMentionTargets, footerLogos, setFooterLogos } = useComposerMentions({
    rpc,
    queries,
    bots,
    integrationsOpen: overlay?.kind === "integrations",
    initialBotsLoaded,
  });
  const shellReady = initialBotsLoaded && (bots.length === 0 || Boolean(active && activeSnapshot));

  useShellReadyMarks({
    botsLoaded: initialBotsLoaded,
    active,
    snapshotBotId: snapshot?.botId,
    ready: shellReady,
  });

  const { scrollRequest, clearScrollRequest, jumpToReplyMessage } = useMessageJump({
    rpc,
    queries,
    thread,
    commitComputer,
    transcript,
    active,
    activeBotId,
    searchParams,
    setSearchParams,
    setPanel,
    setPanelState: rightPanel.setPanelState,
    editRoutine,
    resetRoutineTarget,
  });
  const computerControls = useComputerControls({
    rpc,
    state: computerState,
    panel,
    active,
    bots,
    botsRef,
    activeBotId,
    runStatus: snapshot?.run?.status,
    sandboxProvider: bootstrapMe?.sandboxProvider,
    refreshThread,
    onUpgrade: () => openSettings("billing"),
    onSendError: (message) => composer.setSendError(message),
  });
  const { computerBot, openComputer } = computerControls;
  const composer = useComposerActions({
    rpc,
    pageSession: pages.session,
    activeId: active?.id,
    activeBotId,
    botsRef,
    bootstrapMe,
    activeSnapshot,
    refreshBots,
    refreshThreadRef,
    updateSnapshot: thread.updateSnapshot,
    terminalRunReceipts,
    computerRef: computerState.computerRef,
    commitComputer,
    clearReadBoundary: read.clearReadBoundary,
    flushPendingBrowserNotifications,
  });
  const { sending, sendError, stopRun } = composer;
  const routineList = useRoutineList({
    rpc,
    queries,
    thread,
    active,
    activeBotId,
    refreshThread,
    startRoutine,
    stopRun,
    setSendError: composer.setSendError,
  });

  useRightPanelRestore({
    rightPanel,
    userId,
    spaceId: bootstrapMe?.spaceId,
    panelTarget: active?.id,
    activeId: active?.id,
    routines: thread.routines,
    routinesBotId: thread.routinesBotId,
    searchParams,
    editingRoutineId: editingRoutine?.id,
    restoreRoutine,
    leaveRoutine,
  });

  const openBot = useCallback((id: string) => navigate(`/app/${id}`), [navigate]);
  const { replyToMessage, quoteMessage, markMessageUnread } = useMessageActions({
    activeId: active?.id,
    setReplyTarget: composer.setReplyTarget,
    setReplyQuote: composer.setReplyQuote,
    focusComposer,
    quoteBlocked: computerOpen || mobileSidebarOpen || Boolean(isMobileSidebar && panel),
    markBotUnread: read.markBotUnread,
  });
  const { teachBusy, stopTeaching, refreshActiveTeaching } = useTeaching({
    rpc,
    queries,
    thread,
    activeBotId,
    refreshThreadRef,
    closeComputer: () => setComputerOpen(false),
  });

  const paletteActions = usePaletteActions({
    me: bootstrapMe,
    messagingEnabled: messagingSurfaceEnabled,
    onNewSpace: () => dialogs.setNewSpaceOpen(true),
    onShortcuts: () => setShortcutsOpen(true),
    setOverlay,
    openSettings,
  });
  const { renameSpace, removeSpace, leftSpace } = useSpaceActions({
    rpc,
    alive,
    setSpaces,
    refreshBots,
    bootstrapMe,
    closePanel: () => setPanel(null),
  });

  const shell = (
    <BotsSidebarLayout
      userId={userId}
      collapsed={sidebar.collapsed}
      onCollapsedChange={sidebar.setCollapsedPref}
      onPreviewCollapsedChange={sidebar.setCollapsed}
      computerOpen={computerOpen}
      data-testid="shell-root"
      data-ready={shellReady}
      className="relative flex h-full min-h-0 min-w-0 overflow-hidden bg-background text-foreground/90 [&[data-resizing-sidebar]_*[data-slot=sidebar-gap]]:transition-none [&[data-resizing-sidebar]_*[data-slot=sidebar-container]]:transition-none"
      {...swipeHandlers}
    >
      <ComputerUpdateProgress
        onCompleted={() => {
          if (active) void refreshThread(active.id);
        }}
      />
      {bootstrapMe !== undefined ? (
        <HostComputerPrompt initialMe={bootstrapMe ?? undefined} onMeUpdated={setBootstrapMe} />
      ) : null}
      {userId && bootstrapMe ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={bootstrapMe.timezone}
          onSaved={(me, adopted) => setBootstrapMe((prev) => withSavedTimezone(prev, me, adopted))}
        />
      ) : null}
      <ShellSidebar
        scrollRef={sidebarScrollRef}
        isMobile={isMobileSidebar}
        mobileOpen={mobileSidebarOpen}
        setMobileOpen={setMobileSidebarOpen}
        collapsed={sidebar.collapsed}
        mini={sidebar.mini}
        setCollapsedPref={sidebar.setCollapsedPref}
        search={search}
        bots={bots}
        collapsedSidebarSections={collapsedSidebarSections}
        toggleSidebarSection={toggleSidebarSection}
        navigate={navigate}
        roster={
          <SidebarRoster
            mini={sidebar.mini}
            spaces={sidebar.sidebarSpaces}
            currentSpaceId={bootstrapMe?.spaceId}
            activeBotId={active?.id}
            openSpaceChat={openSpaceChat}
            openSpaceSettings={openSpaceSettings}
            dismissedRunErrorIds={composer.dismissedRunErrorIds}
            displayedRunError={composer.displayedRunError}
            selectedSpecialistId={
              panel === "specialist" ? (specialistRunId ?? undefined) : undefined
            }
            openSpecialist={(runId) => {
              setMobileSidebarOpen(false);
              openSpecialist(runId);
            }}
          />
        }
        footerLogos={footerLogos}
        user={session.data?.user}
        boardEnabled={hasLab(bootstrapMe?.labs, "board")}
        navLinks={desktopBridge() ? [] : (bootstrapMe?.navLinks ?? [])}
        openSettings={openSettings}
        openIntegrations={() => setOverlay({ kind: "integrations" })}
        openSkills={() => setOverlay({ kind: "skills" })}
        openSpaceChat={openSpaceChat}
      />

      <SpecialistPanelProvider value={specialistPanel}>
        <ChatColumn
          drawerOpen={mobileSidebarOpen}
          covered={panelCoversChat}
          findOpen={findOpen}
          findInputRef={findInputRef}
          onCloseFind={() => {
            setFindOpen(false);
            focusComposer();
          }}
          header={
            <ChatHeader
              active={active}
              phoneCallsEnabled={Boolean(bootstrapMe?.phoneCallsEnabled)}
              meetingsEnabled={Boolean(bootstrapMe?.meetingsEnabled)}
              voiceReady={Boolean(voiceStatus?.ready)}
              inCall={Boolean(active) && call?.botId === active?.id}
              panelOpen={chatPanelOpen}
              onOpenNavigation={() => setMobileSidebarOpen(true)}
              onTogglePanel={toggleChatPanel}
              onCall={openCall}
            />
          }
          composer={
            <ChatComposerArea
              composer={composer}
              active={active}
              meId={userId}
              memberName={view.resolveMemberName}
              recordingSkill={Boolean(recordingSkill)}
              running={composerRunning}
              enterToSend={enterToSend}
              sendColors={userBubble}
              modelPicker={chatPreferences.composerModelPicker ? modelShortcuts.pickerProps : null}
              onBotSaved={(updated) =>
                setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot)))
              }
              phoneCallsEnabled={bootstrapMe?.phoneCallsEnabled === true}
              dictationTranscribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
              artifactTarget={view.artifactTarget}
              mentionTargets={composerMentionTargets}
              agentSkills={agentSkills}
              onSlashOpen={refreshAgentSkills}
              openSettings={openSettings}
              setPanel={setPanel}
              setModelFocusRequest={setModelFocusRequest}
            />
          }
        >
          <Transcript
            key={activeSnapshot?.threadId}
            meId={userId}
            scrollRef={thread.messageScroll}
            scrollRequest={scrollRequest}
            onScrollRequestHandled={clearScrollRequest}
            {...view.transcriptProps}
            {...composer.transcriptProps}
            markedUnreadMessageId={read.markedUnreadMessageId}
            showToolActivity={showToolActivity}
            unreadAfterSeq={read.unreadAfterSeq}
            loadingOlder={loadingOlder}
            userBubble={userBubble}
            onCallBack={
              bootstrapMe?.phoneCallsEnabled && active ? () => callBot(active) : undefined
            }
            onLoadOlder={loadOlder}
            onOpenBot={openBot}
            onAnswer={composer.answerMessage}
            onReply={replyToMessage}
            onMarkUnread={markMessageUnread}
            onQuote={quoteMessage}
            onQuoteShortcutChange={registerQuoteShortcut}
            onReact={composer.reactToMessage}
            onJumpToMessage={jumpToReplyMessage}
            onRefresh={refreshActiveThread}
            onBotChanged={refreshBots}
            onAddRoutine={addSkillRoutine}
            voiceReady={Boolean(voiceStatus?.ready)}
            speakingMessageId={speakingMessageId}
            callHoldsSpeaker={callHoldsSpeaker}
            onSpeak={speakMessage}
            onOpenComputer={computerControls.onOpenComputer}
            onReleaseComputer={computerControls.onReleaseComputer}
            rpc={rpc}
          />
        </ChatColumn>
      </SpecialistPanelProvider>

      <PageViewHost />
      <CallCard onSettings={() => openSettings("voice")} />
      <IncomingCall
        bots={bootstrapMe?.phoneCallsEnabled ? bots : []}
        transcribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
        live={liveCallStart(voiceStatus)}
        onAnswered={(botId) => navigate(`/app/${botId}`)}
      />

      <ShellSidePanel
        rpc={rpc}
        panel={panel}
        setPanel={setPanel}
        active={active}
        specialistRunId={specialistRunId}
        setBots={setBots}
        refreshBots={refreshBots}
        onCoversChat={setPanelCoversChat}
        onOverlays={setPanelOverlays}
        computerOpen={computerOpen}
        computerPanel={
          active ? (
            <ComputerPanel
              {...computerControls.panelProps(active)}
              sandboxProvider={bootstrapMe?.sandboxProvider}
              onRecovered={(sandboxProvider) => {
                setBootstrapMe((prev) => (prev ? { ...prev, sandboxProvider } : prev));
                computerControls.holdComputerRecovery();
              }}
              onOpenComputerSettings={
                bootstrapMe?.computerSettingsEnabled === true
                  ? () => openSettings("computer")
                  : undefined
              }
            />
          ) : null
        }
        routineList={routineList}
        routineEditorProps={routineEditorProps}
        modelFocusRequest={modelFocusRequest}
      />

      <Suspense fallback={null}>
        <ShellDialogs
          dialogs={dialogs}
          rpc={rpc}
          alive={alive}
          navigate={navigate}
          refreshBots={refreshBots}
          closeMobileSidebar={() => setMobileSidebarOpen(false)}
          deleteRoutineDialogProps={deleteRoutineDialogProps}
          paletteActions={paletteActions}
        />
        <AppOverlays
          overlay={overlay}
          setOverlay={setOverlay}
          activeBotId={activeBotId.current}
          stdioEnabled={bootstrapMe?.mcpStdioEnabled === true}
          messagingEnabled={messagingSurfaceEnabled}
          onConnectedAppsChange={setFooterLogos}
        />
      </Suspense>

      <Suspense fallback={null}>
        <SettingsOverlays
          rpc={rpc}
          queries={queries}
          overlay={overlay}
          setOverlay={setOverlay}
          settingsSpace={settingsSpace}
          showSettings={settingsSpaceId === null || Boolean(settingsSpace)}
          spaces={spaces}
          renameSpace={renameSpace}
          removeSpace={removeSpace}
          leftSpace={leftSpace}
          refreshSpaces={() => refreshBots()}
          alive={alive}
          user={session.data?.user}
          refetchSession={() => session.refetch({ query: { disableCookieCache: true } })}
          bootstrapMe={bootstrapMe}
          setBootstrapMe={setBootstrapMe}
          messagingEnabled={messagingSurfaceEnabled}
          memoryConfig={memoryProviderConfig}
          openNewSpace={() => dialogs.setNewSpaceOpen(true)}
        />
      </Suspense>

      <KeyboardShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        host={{ desktop: Boolean(desktopBridge()), apple: isApplePlatform() }}
        dictation={dictationAvailable(voiceStatus ? Boolean(voiceStatus.transcribe) : undefined)}
        modelPicker={chatPreferences.composerModelPicker}
      />

      {computerOpen && computerBot ? (
        <ComputerOverlay
          {...computerControls.screenProps}
          bot={computerBot}
          computerViewport={computerState.computerViewport}
          recordingSkill={recordingSkill}
          teachBusy={teachBusy}
          hasControl={computerControls.hasControl}
          composerRunning={composerRunning}
          sending={sending}
          sendError={sendError}
          onStopTeaching={stopTeaching}
          onStopRun={() => void stopRun()}
          onRelease={computerControls.releaseComputer}
          onTakeControl={() => void openComputer(computerBot.id, true)}
          onStart={() => void openComputer(computerBot.id)}
          onRefreshTeaching={refreshActiveTeaching}
          onClose={() => setComputerOpen(false)}
        />
      ) : null}
    </BotsSidebarLayout>
  );

  // Render nothing until the first bot list lands so the chat chrome does not flash a bot-less state.
  return (
    <SpaceRpcProvider spaceId={shellSpaceId}>
      {initialBotsLoaded || initialLoadFailed ? (
        <InboundOriginProvider value={bootstrapMe?.inboundOrigin}>
          <PagesProvider value={pages}>{shell}</PagesProvider>
        </InboundOriginProvider>
      ) : (
        <PageLoading />
      )}
    </SpaceRpcProvider>
  );
}
