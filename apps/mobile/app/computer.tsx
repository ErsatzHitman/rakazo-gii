import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { ComputerMode, ComputerReleaseReason } from "@rakazo/contracts";
import { isComputerAllowanceUsed } from "@rakazo/contracts";
import type { ScreenPageState } from "@rakazo/core";
import {
  COMPUTER_CONTROL_HEARTBEAT_MS,
  COMPUTER_HEARTBEAT_MS,
  createScreenReconnect,
  displayName,
  isRetryableError,
  normalizeRunError,
  screenProbeUrl,
  waitForScreenPage,
} from "@rakazo/core";
import { computerPreviewPlaceholder } from "@rakazo/i18n/computer-preview";
import { computerLabel } from "@rakazo/i18n/computer-usage";
import { translateRunError } from "@rakazo/i18n/run-error";
import { bestEffort } from "@rakazo/logging/best-effort";
import { typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ViewStyle } from "react-native";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { ComputerKeyboardBar } from "../components/computers/computer-keyboard-bar";
import { ComputerModePicker } from "../components/computers/computer-mode-picker";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { NativeActionButton } from "../components/native/native-action-button";
import { LoadingState } from "../components/ui/screen-state";
import { currentApiBase, rpc } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import { dimOnPress } from "../lib/appearance/press";
import { shape } from "../lib/appearance/shape";
import { stacksAtTextScale } from "../lib/appearance/text-scale";
import {
  COMPUTER_LIFECYCLE_TIMEOUT_MS,
  controlLabel,
  embeddableScreenUrl,
  fromScreenPage,
  isProxiedScreenPage,
  nextLoadedScreenUrl,
  retainScreenSource,
  screenPageState,
  screenPageStatus,
  screenStreamKey,
} from "../lib/computers/computer";
import type { ComputerKeyboardCommand } from "../lib/computers/computer-keyboard";
import {
  computerKeyboardReadyProbe,
  computerKeyboardScript,
  createComputerKeyboardBridge,
  isComputerKeyboardReadyMessage,
  NATIVE_COMPUTER_KEYBOARD_BOOT,
} from "../lib/computers/computer-keyboard";
import { useComputerBoot } from "../lib/computers/use-computer-boot";
import { computerPreviewHeight, tabletopLayout } from "../lib/layout/fold-layout";
import { useFoldRegions } from "../lib/layout/fold-regions";
import { useContentWidth } from "../lib/layout/pane-layout";
import { useSideInsets } from "../lib/layout/side-insets";
import { useMobileTokens } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { useAppForeground } from "../lib/platform/app-foreground";
export default function Computer() {
  const { botId } = useLocalSearchParams<{ botId?: string }>();
  if (!botId) return <LeaveComputer />;
  return <ComputerScreen botId={botId} />;
}

/** Only a hand-typed link opens this without a bot: go back to the chat beneath it, never a second one. */
function LeaveComputer() {
  const router = useRouter();
  useEffect(() => {
    router.dismissTo("/");
  }, [router]);
  return null;
}

function ComputerScreen({ botId }: { botId: string }) {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const windowSize = useWindowDimensions();
  const contentWidth = useContentWidth() ?? windowSize.width;
  const stacked = contentWidth < 360 || stacksAtTextScale(windowSize.fontScale);
  const folds = useFoldRegions();
  const { name: nameParam } = useLocalSearchParams<{ name?: string }>();
  const name = displayName(nameParam, t`Bot`);
  const foreground = useAppForeground();
  const {
    computer,
    setComputer,
    screenUrl,
    setScreenUrl,
    error,
    setError,
    readyBotId,
    setReadyBotId,
    booting,
    setBootingCount,
    bootFailed,
    setBootFailed,
    refreshController,
    bootComputer,
  } = useComputerBoot(botId);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [screenOriginError, setScreenOriginError] = useState(false);
  const [switchingCount, setSwitchingCount] = useState(0);
  const switching = switchingCount > 0;
  const [computerOpen, setComputerOpen] = useState(false);
  // The keyboard closes on the Hand back tap, not when the server answers.
  const [releasing, setReleasing] = useState(false);
  const autoBooted = useRef<string | null>(null);
  const screenWebViewRef = useRef<WebView<object>>(null);
  const keyboardGate = useRef({
    key: "",
    session: 0,
    bridge: createComputerKeyboardBridge(),
  });
  const heldScreenUrl = useRef<string | null>(null);
  // Bumped to load the screen page again after the app returns from the background or the
  // WebView loses its renderer; either can leave the stream black until it reconnects.
  const [screenReload, setScreenReload] = useState(0);

  const embeddedScreenUrl = embeddableScreenUrl(screenUrl, currentApiBase());
  // Every screen URL read rotates its token, so only a different stream earns a fresh load.
  // Clearing on a rotated token reloaded a screen this device cannot reach every few seconds,
  // and each reload blanked the preview in place of the error.
  const embeddedScreenStream = embeddedScreenUrl ? screenStreamKey(embeddedScreenUrl) : null;
  useEffect(() => setScreenError(null), [embeddedScreenStream]);
  // Without a WebView a dropped URL never fails on its own, so say so instead of a dead preview.
  const unreachableScreen =
    computer?.state === "running" && Boolean(screenUrl) && !embeddedScreenUrl;

  const hasControl =
    computer?.controlHolder === "user" &&
    computer.controlBotId === botId &&
    !computer.controlledByOther;
  // Propped open like a laptop, the desktop stays above the fold and the keys go below it.
  const tabletop = hasControl ? tabletopLayout(windowSize.width, windowSize.height, folds) : null;
  const screenVisible =
    computerOpen && computer?.state === "running" && Boolean(embeddedScreenUrl) && !screenError;
  const loadedScreenUrl = nextLoadedScreenUrl(
    heldScreenUrl.current,
    embeddedScreenUrl,
    screenVisible,
  );
  heldScreenUrl.current = loadedScreenUrl;
  // The gate follows the page the WebView actually loaded. A capability refresh that
  // does not reload that page must not open a session the bridge will never acknowledge.
  const keyboardSurfaceKey = `${computerOpen}:${hasControl}:${screenReload}:${loadedScreenUrl ?? ""}`;
  if (keyboardGate.current.key !== keyboardSurfaceKey) {
    keyboardGate.current = {
      key: keyboardSurfaceKey,
      session: keyboardGate.current.session + 1,
      bridge: createComputerKeyboardBridge(),
    };
  }
  const keyboardSession = String(keyboardGate.current.session);

  useEffect(() => {
    if (!computerOpen || !hasControl || !loadedScreenUrl) return;
    const gate = keyboardGate.current;
    if (gate.bridge.isReady()) return;
    const webView = screenWebViewRef.current;
    if (!webView) return;
    webView.injectJavaScript(computerKeyboardReadyProbe(String(gate.session)));
  }, [computerOpen, hasControl, loadedScreenUrl, embeddedScreenUrl, keyboardSession]);

  function injectKeyboardCommands(commands: ComputerKeyboardCommand[]) {
    const webView = screenWebViewRef.current;
    if (!webView) return;
    for (const command of commands) webView.injectJavaScript(computerKeyboardScript(command));
  }

  const label = computerLabel(computer?.mode, name);
  const status = booting && computer?.state === "suspended" ? label : controlLabel(computer, name);
  const stackActions = stacked || status === label;

  useScreenHeader({ title: label });

  const refresh = refreshController.refresh;

  useEffect(() => {
    setComputer(null);
    setScreenUrl(null);
    setScreenError(null);
    setScreenOriginError(false);
    setError(null);
    setReadyBotId(null);
    setBootingCount(0);
    setBootFailed(false);
    setSwitchingCount(0);
    setComputerOpen(false);
    autoBooted.current = null;
    if (botId) refreshController.start();
    return () => refreshController.dispose();
  }, [botId, refreshController]);

  // The computer status poll and the live WebView are expensive; neither should
  // run while the app is in the background.
  useEffect(() => {
    if (!botId) return;
    if (foreground) refreshController.resume();
    else refreshController.pause();
  }, [botId, foreground, refreshController]);

  useEffect(() => {
    if (!botId || readyBotId !== botId || switching || !computer) return;
    if (computer.state === "booting" || computer.state === "suspended") return;
    if (autoBooted.current === botId) return;
    autoBooted.current = botId;
    void bootComputer({
      takeControl: false,
      showProgress: computer.state !== "running",
      force: true,
    }).catch(() => undefined);
  }, [readyBotId, botId, computer?.state, switching]);

  const reloadScreen = useCallback(async () => {
    await refresh().catch(() => undefined);
    heldScreenUrl.current = null;
    setScreenError(null);
    setScreenReload((count) => count + 1);
  }, [refresh]);

  // A screen that drops after connecting loads again by itself now and then; the load goes
  // through the screen's full authorization, so a revoked one stays closed.
  // One reconnect at a time: once its reload is on its way, the same drop's further reports
  // must not start another.
  const screenReconnecting = useRef(false);
  // Each bot's screen has its own reconnect budget, so a committed switch of bots starts a
  // fresh one. useMemo ties the new budget to a committed render: a render that never
  // commits, such as a suspended transition toward another bot that is then cancelled,
  // leaves the screen on screen with its budget.
  const screenReconnect = useMemo(() => createScreenReconnect(), [botId]);
  const screenReconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const screenReconnectWait = useRef<AbortController | null>(null);
  const currentScreenUrl = useRef<string | null>(null);
  currentScreenUrl.current = loadedScreenUrl ?? embeddedScreenUrl;
  const onScreenState = useCallback(
    (state: ScreenPageState) => {
      const next = screenReconnect.report(state);
      if (next !== "reconnect") {
        // A drop that won't reconnect by itself shows why, with Retry.
        const failed = next === "error";
        setScreenOriginError(failed);
        setScreenError(
          !failed
            ? null
            : state === "failed"
              ? t`Could not connect to the computer screen`
              : t`The screen connection closed.`,
        );
        return;
      }
      // One reconnect at a time: while its reload is still on its way, further reports of the
      // same drop only describe it again and must not start a second reload.
      if (screenReconnecting.current) return;
      screenReconnecting.current = true;
      clearTimeout(screenReconnectTimer.current);
      screenReconnectWait.current?.abort();
      const wait = new AbortController();
      screenReconnectWait.current = wait;
      const url = currentScreenUrl.current;
      const delay = screenReconnect.delayMs();
      screenReconnectTimer.current = setTimeout(() => {
        // Wait out an API that can't be reached, so the one reconnect isn't spent on it; the
        // reload then shows whatever the page answers.
        // Only the proxy answers probes; another screen is loaded again straight away.
        const probe = url && isProxiedScreenPage(url) ? screenProbeUrl(url) : null;
        void waitForScreenPage(
          async (signal) => (probe ? screenPageStatus(probe, fetch, signal) : 200),
          { signal: wait.signal },
        ).then((outcome) => {
          if (outcome === "cancelled") {
            screenReconnecting.current = false;
            return;
          }
          void reloadScreen();
        });
      }, delay);
    },
    [reloadScreen, screenReconnect, t],
  );
  const onScreenLoadStart = useCallback(() => {
    screenReconnecting.current = false;
    screenReconnect.loaded();
  }, [screenReconnect]);
  // Closing the screen, leaving the app, switching bots or a new screen URL (taking or
  // releasing control) cancels a pending reconnect.
  useEffect(
    () => () => {
      screenReconnectWait.current?.abort();
      clearTimeout(screenReconnectTimer.current);
      screenReconnecting.current = false;
    },
    // A renewed link for the same screen keeps the page and the pending reconnect.
    [
      botId,
      computerOpen,
      foreground,
      embeddedScreenUrl ? screenStreamKey(embeddedScreenUrl) : null,
    ],
  );

  useEffect(() => {
    if (!computerOpen) return;
    let backgrounded = false;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") backgrounded = true;
      if (state !== "active" || !backgrounded) return;
      backgrounded = false;
      void reloadScreen();
    });
    return () => subscription.remove();
  }, [computerOpen, reloadScreen]);

  useEffect(() => {
    if (!botId || !foreground || computer?.state !== "running") return;
    // A refused heartbeat (403, 404, 426...) stops until the computer's state changes.
    const ping = () =>
      void rpc("computer/heartbeat", { botId }).catch((error: unknown) => {
        if (!isRetryableError(error)) clearInterval(timer);
      });
    // Control lasts only while the app checks in, so the person holding it checks in often.
    const timer = setInterval(
      ping,
      hasControl ? COMPUTER_CONTROL_HEARTBEAT_MS : COMPUTER_HEARTBEAT_MS,
    );
    ping();
    return () => clearInterval(timer);
  }, [botId, computer?.state, foreground, hasControl]);

  // Control ends with the screen: closing it, switching bots, or leaving hands it back. The
  // server tells the holder their lease, and the hand back names it, so a late one from an old
  // screen never ends newer control.
  const heldBotId = hasControl && computerOpen ? botId : undefined;
  const heldLeaseId = heldBotId ? computer?.controlLeaseId : undefined;
  useEffect(() => {
    if (!heldBotId || !heldLeaseId) return;
    return () => {
      void rpc("computer/release", { botId: heldBotId, leaseId: heldLeaseId }).catch(
        () => undefined,
      );
    };
  }, [heldBotId, heldLeaseId]);

  /** Open the full window. Only an explicit Take control asks for the lease. */
  async function openComputer({ takeControl }: { takeControl: boolean }) {
    if (!botId) return;
    autoBooted.current = botId;
    const needsTakeover = takeControl && !hasControl;
    try {
      const opened = await bootComputer({
        takeControl: needsTakeover,
        showProgress: needsTakeover || computer?.state !== "running",
        force: computer?.state !== "running",
      });
      if (!opened || !refreshController.isActive()) return;
      setComputerOpen(true);
      setScreenError(null);
    } catch {
      // error already set
    }
  }

  function dismissDiskWarning() {
    setComputer((current) => current && { ...current, diskFullPercent: undefined });
    void rpc("computer/dismissDiskWarning", { botId: botId ?? "" }).catch(() => undefined);
  }

  async function cleanUpDisk() {
    setCleaningUp(true);
    try {
      await rpc("threads/send", {
        botId: botId ?? "",
        text: t`Your computer's disk is nearly full. Free up space by removing build output and caches you no longer need.`,
      });
      dismissDiskWarning();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCleaningUp(false);
    }
  }

  async function releaseComputer(reason?: ComputerReleaseReason) {
    if (!botId || !refreshController.isActive()) return;
    const action = refreshController.beginAction();
    setReleasing(true);
    try {
      // Hand back and I'm done end whatever control this person holds on the bot's screen.
      await rpc("computer/release", { botId, reason });
      if (!action.isActive()) return;
      setComputerOpen(false);
      await action.refresh().catch(() => undefined);
    } catch {
      if (action.isActive()) {
        setScreenOriginError(false);
        setScreenError(t`Could not continue`);
      }
    } finally {
      setReleasing(false);
      action.finish();
    }
  }

  async function setComputerMode(mode: ComputerMode) {
    if (!botId || !refreshController.isActive() || mode === computer?.mode) return;
    const action = refreshController.beginAction();
    setSwitchingCount((count) => count + 1);
    setError(null);
    try {
      if (hasControl) {
        await rpc("computer/release", {
          botId,
          reason: computer?.takeoverRequested ? "skipped" : undefined,
        });
      }
      if (!action.isActive()) return;
      await rpc("bots/setComputer", { botId, mode }, { timeoutMs: COMPUTER_LIFECYCLE_TIMEOUT_MS });
      if (!action.isActive()) return;
      setComputer(null);
      setScreenUrl(null);
      autoBooted.current = null;
      await action.refresh();
    } catch (err) {
      if (!action.isActive()) return;
      setError(errorText(err, t`Could not switch computer`));
    } finally {
      if (action.isActive()) setSwitchingCount((count) => count - 1);
      action.finish();
    }
  }

  const keyboardBar = hasControl ? (
    <ComputerKeyboardBar
      active={computerOpen && !releasing}
      onCommand={(command) => {
        injectKeyboardCommands(keyboardGate.current.bridge.push(command));
      }}
    />
  ) : null;
  const screenProblem =
    (computer?.state === "running" || !screenOriginError ? screenError : null) ??
    (unreachableScreen
      ? t`Could not load the desktop. This device cannot reach the screen URL.`
      : null);
  // Booting shows in the preview; the header and Back stay, and leaving lets the boot finish.
  const bootPending = booting || computer?.state === "booting";
  // Retrying cannot help while the computer allowance is exhausted.
  const allowanceUsed = computer?.state !== "running" && isComputerAllowanceUsed(error);
  const canRetry = !allowanceUsed && !bootPending && (bootFailed || computer?.state === "error");
  const errorMessage =
    allowanceUsed && error ? normalizeRunError(error, translateRunError).summary : error;
  const failureMessage =
    errorMessage ??
    (canRetry ? t`Something went wrong while it was starting. Try again in a moment.` : null);
  const failureTitle =
    canRetry && computer?.state !== "running"
      ? computer?.state === "error"
        ? computerPreviewPlaceholder(computer.state, false)
        : t`Couldn't start the computer`
      : null;
  const failure = failureMessage ? (
    <View accessibilityRole="alert" style={{ gap: 8 }}>
      {failureTitle ? (
        <Text style={{ ...typeScale.cardTitle, color: tokens.destructive }}>{failureTitle}</Text>
      ) : null}
      {failureMessage !== failureTitle ? (
        <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
          {failureMessage}
        </Text>
      ) : null}
    </View>
  ) : null;
  // A running status can outlive the screen. Keep a live preview, otherwise replace its placeholder.
  const failedPreview =
    failure &&
    !bootPending &&
    !screenProblem &&
    !(computer?.state === "running" && embeddedScreenUrl);
  const placeholder =
    screenProblem ?? computerPreviewPlaceholder(computer?.state, booting, "takeControl");
  const retryBootAction = canRetry ? (
    <NativeActionButton
      label={t`Try again`}
      prominence="primary"
      size="default"
      style={failedPreview ? { marginTop: 16 } : { marginBottom: 16 }}
      onPress={() =>
        void bestEffort(
          "Retry computer startup",
          bootComputer({ takeControl: false, showProgress: true, force: true }),
        )
      }
    />
  ) : null;
  const screenRetry =
    unreachableScreen ||
    (computer?.state === "running" && screenOriginError && Boolean(screenError));
  function renderScreenRetry(style: ViewStyle) {
    if (!screenRetry) return null;
    return (
      <NativeActionButton
        style={style}
        label={t`Retry screen`}
        prominence="primary"
        size="default"
        onPress={() => {
          // A pressed retry starts the screen's reconnects over, with their whole budget.
          screenReconnect.reset();
          void reloadScreen();
        }}
      />
    );
  }

  return (
    // The full window's Modal is a child of this scroll view. A tap there, on Close or on the
    // native keyboard bar, must never just dismiss the computer keyboard; only the bar closes it.
    <ScrollView
      style={[{ flex: 1, backgroundColor: tokens.background }, sideInsets]}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40 }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="always"
    >
      {failure && !failedPreview ? <View style={{ marginBottom: 16 }}>{failure}</View> : null}
      {renderScreenRetry({ marginBottom: 16 })}
      {failedPreview ? null : retryBootAction}
      <View
        style={{
          ...shape.card,
          ...(failedPreview
            ? { padding: 16 }
            : { height: computerPreviewHeight(windowSize.height) }),
          overflow: "hidden",
          backgroundColor: tokens.card,
        }}
      >
        {computerOpen ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
              {t`Open in full window`}
            </Text>
          </View>
        ) : failedPreview ? (
          failure
        ) : !computer && !bootPending && !screenProblem ? (
          <LoadingState inline style={{ flex: 1 }} />
        ) : foreground && computer?.state === "running" && embeddedScreenUrl && !screenError ? (
          <ScreenWebView
            key={screenReload}
            url={embeddedScreenUrl}
            interactive={false}
            onScreenState={onScreenState}
            onLoadStart={onScreenLoadStart}
            onRendererLost={() => void reloadScreen()}
            onError={() => {
              refreshController.invalidateScreen();
              setScreenOriginError(true);
              setScreenError(
                t`Could not load the desktop. This device cannot reach the screen URL.`,
              );
            }}
          />
        ) : (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              padding: 16,
            }}
          >
            {bootPending ? <ActivityIndicator size="large" color={tokens.mutedForeground} /> : null}
            <Text
              style={{ ...typeScale.secondary, color: tokens.mutedForeground, textAlign: "center" }}
            >
              {placeholder}
            </Text>
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bootPending ? placeholder : t`Open computer`}
          accessibilityState={{ disabled: bootPending, busy: bootPending }}
          disabled={bootPending}
          onPress={() => void openComputer({ takeControl: false })}
          style={dimOnPress({ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 })}
        />
      </View>
      {failedPreview ? retryBootAction : null}
      <View
        style={{
          marginTop: 16,
          flexDirection: stackActions ? "column" : "row",
          alignItems: stacked ? "flex-start" : "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        {status !== label ? (
          <Text
            style={{
              ...typeScale.secondary,
              color: tokens.mutedForeground,
              ...(stacked ? { alignSelf: "stretch" } : { flex: 1 }),
            }}
          >
            {status}
          </Text>
        ) : null}
        {hasControl ? (
          <ComputerReleaseActions
            takeoverRequested={computer?.takeoverRequested ?? false}
            onRelease={releaseComputer}
          />
        ) : (
          <NativeActionButton
            label={t`Take control`}
            prominence="secondary"
            fill={stackActions}
            disabled={bootPending}
            onPress={() => void openComputer({ takeControl: true })}
          />
        )}
      </View>
      {computer?.diskFullPercent !== undefined ? (
        <View
          style={{
            marginTop: 16,
            flexDirection: stacked ? "column" : "row",
            alignItems: stacked ? "flex-start" : "center",
            gap: 12,
          }}
        >
          <Text
            style={{
              ...typeScale.secondary,
              color: tokens.warning,
              ...(stacked ? { alignSelf: "stretch" } : { flex: 1 }),
            }}
          >
            {t`Computer is ${ph({ percent: computer.diskFullPercent })}% full`}
          </Text>
          <NativeActionButton label={t`Dismiss`} prominence="plain" onPress={dismissDiskWarning} />
          <NativeActionButton
            label={t`Clean up`}
            prominence="secondary"
            busy={cleaningUp}
            onPress={() => void cleanUpDisk()}
          />
        </View>
      ) : null}
      <ComputerModePicker
        // Restacking the row above leaves the native picker at its old measured height; remount it.
        key={stacked ? "stacked" : "row"}
        value={computer?.mode}
        disabled={switching || bootPending}
        onChange={(mode) => void setComputerMode(mode)}
      />

      <Modal
        visible={computerOpen}
        animationType="fade"
        presentationStyle="fullScreen"
        supportedOrientations={["portrait", "landscape-left", "landscape-right"]}
        onRequestClose={() => setComputerOpen(false)}
      >
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <KeyboardAvoidingView
            behavior="height"
            enabled={!tabletop}
            style={{ flex: 1, backgroundColor: tokens.background }}
          >
            <SafeAreaView
              edges={["top", "left", "right"]}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 6,
              }}
            >
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    ...typeScale.cardTitle,
                    flexShrink: 1,
                    color: tokens.foreground,
                  }}
                >
                  {label}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {hasControl ? (
                  <ComputerReleaseActions
                    takeoverRequested={computer?.takeoverRequested ?? false}
                    onRelease={releaseComputer}
                  />
                ) : (
                  <NativeActionButton
                    label={t`Take control`}
                    prominence="secondary"
                    fill={false}
                    style={{ alignSelf: "center" }}
                    onPress={() =>
                      void bootComputer({ takeControl: true, showProgress: false }).catch(
                        () => undefined,
                      )
                    }
                  />
                )}
                <GlassIconButton
                  accessibilityLabel={t`Close computer`}
                  onPress={() => setComputerOpen(false)}
                  ios="xmark"
                  android="close"
                  iconSize={18}
                />
              </View>
            </SafeAreaView>
            {hasControl && computer?.shared ? (
              <Text
                testID="computer-shared-browser"
                style={[styles.sharedBrowser, { color: tokens.mutedForeground }]}
              >
                {t`Sites you sign in to stay signed in for everyone in this space`}
              </Text>
            ) : null}
            <View style={{ flex: 1, backgroundColor: tokens.card }}>
              {foreground && loadedScreenUrl ? (
                <ScreenWebView
                  key={screenReload}
                  url={loadedScreenUrl}
                  interactive={hasControl}
                  nativeKeyboard={hasControl}
                  keyboardSession={keyboardSession}
                  webViewRef={screenWebViewRef}
                  onKeyboardMessage={(data) => {
                    const gate = keyboardGate.current;
                    if (!isComputerKeyboardReadyMessage(data, String(gate.session))) return;
                    injectKeyboardCommands(gate.bridge.ready());
                  }}
                  onScreenState={onScreenState}
                  onLoadStart={onScreenLoadStart}
                  onRendererLost={() => void reloadScreen()}
                  onError={() => {
                    refreshController.invalidateScreen();
                    setScreenOriginError(true);
                    setScreenError(
                      t`Could not load the desktop. This device cannot reach the screen URL.`,
                    );
                  }}
                />
              ) : (
                <ScrollView
                  keyboardShouldPersistTaps="always"
                  contentContainerStyle={{
                    flexGrow: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 16,
                  }}
                >
                  {failedPreview ? (
                    failure
                  ) : (
                    <Text
                      style={{
                        ...typeScale.secondary,
                        color: tokens.mutedForeground,
                        textAlign: "center",
                      }}
                    >
                      {placeholder}
                    </Text>
                  )}
                  {failedPreview ? retryBootAction : null}
                  {renderScreenRetry({ marginTop: 16 })}
                </ScrollView>
              )}
            </View>
            {tabletop ? (
              // A fixed lower half, so the keyboard lifts the bar without pushing the desktop.
              <View style={{ height: windowSize.height - tabletop.top, paddingTop: tabletop.gap }}>
                <KeyboardAvoidingView
                  behavior="height"
                  style={{ flex: 1, justifyContent: "flex-end" }}
                >
                  {keyboardBar}
                </KeyboardAvoidingView>
              </View>
            ) : (
              keyboardBar
            )}
          </KeyboardAvoidingView>
        </SafeAreaProvider>
      </Modal>
    </ScrollView>
  );
}

function ComputerReleaseActions({
  takeoverRequested,
  onRelease,
}: {
  takeoverRequested: boolean;
  onRelease: (reason?: ComputerReleaseReason) => Promise<void>;
}) {
  const { t } = useLingui();
  const actions: Array<{ label: string; reason?: ComputerReleaseReason; primary?: boolean }> =
    takeoverRequested
      ? [
          { label: t`Skip`, reason: "skipped" },
          { label: t`I’m done`, reason: "done", primary: true },
        ]
      : [{ label: t`Hand back control` }];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {actions.map((action) => (
        <NativeActionButton
          key={action.label}
          label={action.label}
          prominence={action.primary ? "primary" : "secondary"}
          fill={false}
          style={{ alignSelf: "center" }}
          onPress={() => void onRelease(action.reason)}
        />
      ))}
    </View>
  );
}

const PAGE_LOADED = "rakazo-computer-page-loaded";

function ScreenWebView({
  url,
  interactive,
  nativeKeyboard = false,
  keyboardSession,
  webViewRef,
  onKeyboardMessage,
  onScreenState,
  onLoadStart,
  onRendererLost,
  onError,
}: {
  url: string;
  interactive: boolean;
  nativeKeyboard?: boolean;
  keyboardSession?: string;
  webViewRef?: RefObject<WebView<object> | null>;
  onKeyboardMessage?: (data: string) => void;
  onScreenState?: (state: ScreenPageState) => void;
  onLoadStart?: () => void;
  onRendererLost?: () => void;
  onError: () => void;
}) {
  const tokens = useMobileTokens();
  const sourceUrl = useRef(url);
  sourceUrl.current = retainScreenSource(sourceUrl.current, url);
  const loadedSource = sourceUrl.current;
  const loadedPageUrl = useRef<string | null>(null);
  const reportStarted = useRef(false);
  const reportCallback = useRef(onScreenState);
  reportCallback.current = onScreenState;
  useEffect(() => {
    reportStarted.current = false;
  }, [loadedSource, nativeKeyboard]);
  // Android emits a synthetic load finish before an error. Its injected script runs only
  // on successful page completion, including direct desktops that send no stream reports.
  const pageLoad = useMemo(() => ({}), [loadedSource, nativeKeyboard]);
  const [visiblePage, setVisiblePage] = useState<typeof pageLoad | null>(null);
  const hidden = Platform.OS === "android" && visiblePage !== pageLoad;
  const proxy = isProxiedScreenPage(loadedSource);
  const keyboardProbe =
    nativeKeyboard && keyboardSession ? computerKeyboardReadyProbe(keyboardSession) : undefined;
  useTimeout(
    () => {
      if (!proxy) onError();
      else if (!reportStarted.current) reportCallback.current?.("failed");
    },
    proxy || hidden ? 15_000 : null,
    pageLoad,
  );
  return (
    <>
      <WebView
        ref={webViewRef}
        // Reload when control enables the native keyboard. The boot script only
        // runs on load, and a view-only page never attaches the key bridge.
        key={`${nativeKeyboard ? "keys" : "view"}:${sourceUrl.current}`}
        source={{ uri: sourceUrl.current }}
        injectedJavaScriptBeforeContentLoaded={
          nativeKeyboard ? NATIVE_COMPUTER_KEYBOARD_BOOT : undefined
        }
        injectedJavaScript={
          Platform.OS === "android"
            ? `window.ReactNativeWebView?.postMessage(${JSON.stringify(PAGE_LOADED)});${keyboardProbe ?? "true;"}`
            : keyboardProbe
        }
        onMessage={(event) => {
          if (event.nativeEvent.data === PAGE_LOADED) {
            setVisiblePage(pageLoad);
            return;
          }
          const state = fromScreenPage(
            event.nativeEvent.url,
            sourceUrl.current,
            loadedPageUrl.current,
          )
            ? screenPageState(event.nativeEvent.data)
            : null;
          if (state) {
            if (state === "connected") setVisiblePage(pageLoad);
            if (state !== "loading") reportStarted.current = true;
            onScreenState?.(state);
          } else if (nativeKeyboard) onKeyboardMessage?.(event.nativeEvent.data);
        }}
        onLoadStart={(event) => {
          loadedPageUrl.current = event?.nativeEvent?.url ?? null;
          onLoadStart?.();
        }}
        style={{ flex: 1, backgroundColor: tokens.background }}
        containerStyle={hidden ? { opacity: 0 } : undefined}
        renderError={() => <View />}
        pointerEvents={interactive && !hidden ? "auto" : "none"}
        // A view-only screen is a picture: keep its page, including the hidden keyboard field,
        // out of VoiceOver and TalkBack.
        accessibilityElementsHidden={hidden || !interactive}
        importantForAccessibility={interactive && !hidden ? "auto" : "no-hide-descendants"}
        javaScriptEnabled
        domStorageEnabled
        keyboardDisplayRequiresUserAction={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        originWhitelist={["*"]}
        mixedContentMode="always"
        setSupportMultipleWindows={false}
        scrollEnabled={false}
        overScrollMode="never"
        onError={onError}
        onHttpError={onError}
        onRenderProcessGone={onRendererLost}
        onContentProcessDidTerminate={onRendererLost}
      />
      {hidden ? (
        <ActivityIndicator
          accessibilityLabel={computerPreviewPlaceholder("running", false)}
          color={tokens.mutedForeground}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sharedBrowser: { ...typeScale.footnote, paddingHorizontal: 16, paddingBottom: 6 },
});
