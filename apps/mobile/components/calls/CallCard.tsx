import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { accountDisplay, resolvePersonaColorDef } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import { AudioModule } from "expo-audio";
import { useKeepAwake } from "expo-keep-awake";
import { useRouter } from "expo-router";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { currentSessionGeneration, subscribeSessionGeneration } from "../../lib/api/session";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { startCallBackground, stopCallBackground } from "../../lib/calls/call-background";
import type { CallPhase } from "../../lib/calls/call-session";
import {
  hangUp,
  stopLiveWork,
  stopReply,
  toggleMute,
  useCallSession,
} from "../../lib/calls/call-session";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useMobileTokens } from "../../lib/native/native";
import { accountRpcQuery, queryClient } from "../../lib/query/query";
import { BotAvatar } from "../bots/bot-avatar";
import { GlassIconButton } from "../native/glass-icon-button";

// Only a live call draws the orb, so a turn-based call never loads it or its drawing library.
const LiveOrb = lazy(() => import("./orb/LiveOrb").then((module) => ({ default: module.LiveOrb })));

const BARS = [9, 17, 26, 14, 21, 11, 7];
const START_RETRY_MS = 3000;
const START_ATTEMPTS = 20;

/** Fallback until the native call service owns the call. */
function KeepCallAwake() {
  useKeepAwake("rakazo-call");
  return null;
}

export function CallCard() {
  const call = useCallSession();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The card stays mounted across account switches; the next account reads its own initial.
  useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const [serviceStarted, setServiceStarted] = useState(false);
  const serviceStartedFor = useRef<string | null>(null);
  const startSeq = useRef(0);
  const onCall = Boolean(call);
  const me = useQuery({ ...accountRpcQuery("me"), enabled: onCall }, queryClient).data;
  const initial = me ? (accountDisplay(me, t`You`).initial ?? "") : "";
  // A crash inside the call UI unmounts this card without ending the call, so the
  // service and its wake lock are released here rather than on the next call change.
  const mountedCall = useRef(false);
  mountedCall.current = onCall;
  useEffect(
    () => () => {
      if (mountedCall.current) void stopCallBackground();
    },
    [],
  );

  // A microphone foreground service keeps the call alive when the display sleeps.
  // Start it only after the microphone permission is granted; retry when the call
  // phase changes or a moment passes, because the first turn may have just shown
  // the permission prompt.
  useEffect(() => {
    if (!call) {
      startSeq.current += 1;
      serviceStartedFor.current = null;
      setServiceStarted(false);
      void stopCallBackground();
      return;
    }
    if (Platform.OS !== "android" || serviceStartedFor.current === call.botId) return;
    startSeq.current += 1;
    const seq = startSeq.current;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const retry = () => {
      if (cancelled || attempts >= START_ATTEMPTS) return;
      attempts += 1;
      timer = setTimeout(() => void attempt(), START_RETRY_MS);
    };
    const attempt = async () => {
      try {
        const permission = await AudioModule.getRecordingPermissionsAsync();
        if (cancelled || seq !== startSeq.current) return;
        if (!permission.granted) return retry();
        const started = await startCallBackground(call.botName);
        // A newer attempt owns the service now, so its result decides the fallback.
        if (cancelled || seq !== startSeq.current) return;
        if (!started) return retry();
        serviceStartedFor.current = call.botId;
        setServiceStarted(true);
      } catch {
        // Keep the screen-awake fallback when the native service is unavailable.
      }
    };
    void attempt();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [call?.botId, call?.botName, call?.phase]);

  if (!call) return null;
  const { live } = call;
  // Stop takes the Settings slot while there is something to stop: the bot's work on a live
  // call, or the reply being said on a turn-based one, so the caller can talk.
  const stoppable = live ? live.stoppable : call.phase === "speaking";
  // What is being said right now: the bot's tail while it speaks, otherwise what the caller said.
  const liveLine = live
    ? call.phase === "speaking"
      ? { text: call.caption || call.heard, bot: Boolean(call.caption) }
      : { text: call.heard || call.caption, bot: !call.heard }
    : null;
  return (
    <View style={[styles.dock, { marginBottom: insets.bottom + 8 }]}>
      {Platform.OS !== "android" || !serviceStarted ? <KeepCallAwake /> : null}
      <View style={[styles.card, { backgroundColor: tokens.card }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`On a call with ${ph({ name: call.botName })}`}
          onPress={() => router.dismissTo("/")}
          style={dimOnPress(styles.row)}
        >
          <BotAvatar
            color={call.botColor}
            avatarSet={call.botAvatarSet}
            identity={call.botId}
            size={shape.circleCompact.width}
            motion="live"
          />
          <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>
            {call.botName}
          </Text>
          <View style={styles.signal}>
            {live ? (
              <Suspense fallback={null}>
                <LiveOrb
                  state={live.orb}
                  color={resolvePersonaColorDef(call.botId, call.botColor).hex}
                />
              </Suspense>
            ) : (
              <Waveform phase={call.phase} muted={call.muted} />
            )}
          </View>
          <View style={[styles.initial, { backgroundColor: tokens.muted }]}>
            <Text numberOfLines={1} style={[typeScale.label, { color: tokens.foreground }]}>
              {initial}
            </Text>
          </View>
        </Pressable>
        <View style={styles.actions}>
          <GlassIconButton
            accessibilityLabel={stoppable ? t`Stop` : t`Settings`}
            ios={stoppable ? "stop.fill" : "gearshape"}
            android={stoppable ? "stop" : "settings-outline"}
            fallbackStyle={{ backgroundColor: tokens.glassFill }}
            onPress={stoppable ? (live ? stopLiveWork : stopReply) : () => router.push("/voice")}
          />
          <GlassIconButton
            accessibilityLabel={call.muted ? t`Unmute` : t`Mute`}
            ios={call.muted ? "mic.slash" : "mic"}
            android={call.muted ? "mic-off-outline" : "mic-outline"}
            selected={call.muted}
            fallbackStyle={{ backgroundColor: tokens.glassFill }}
            onPress={toggleMute}
          />
          <GlassIconButton
            accessibilityLabel={t`Hang up`}
            ios="phone.down.fill"
            android={{ material: "phone-hangup" }}
            color={tokens.destructiveForeground}
            tint={tokens.destructiveFill}
            fallbackStyle={{ backgroundColor: tokens.destructiveFill }}
            onPress={hangUp}
          />
        </View>
        {liveLine?.text ? (
          <Text
            numberOfLines={2}
            style={[
              styles.line,
              { color: liveLine.bot ? tokens.foreground : tokens.mutedForeground },
            ]}
          >
            {liveLine.text}
          </Text>
        ) : !live && call.phase === "listening" && call.caption ? (
          <Text style={[styles.line, { color: tokens.mutedForeground }]}>{call.caption}</Text>
        ) : null}
      </View>
    </View>
  );
}

function Waveform({ phase, muted }: { phase: CallPhase; muted: boolean }) {
  const tokens = useMobileTokens();
  const reduceMotion = useReducedMotion();
  const values = useRef(BARS.map(() => new Animated.Value(0.35))).current;
  const still = phase === "thinking" || (phase === "listening" && muted) || reduceMotion;

  useEffect(() => {
    if (still) {
      for (const value of values) value.setValue(0.35);
      return;
    }
    const duration = phase === "speaking" ? 300 : 600;
    const loops = values.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 90),
          Animated.timing(value, { toValue: 1, duration, useNativeDriver: true }),
          Animated.timing(value, { toValue: 0.35, duration, useNativeDriver: true }),
        ]),
      ),
    );
    for (const loop of loops) loop.start();
    return () => {
      for (const loop of loops) loop.stop();
    };
  }, [phase, still, values]);

  return (
    <View accessible={false} style={styles.waveform}>
      {BARS.map((height, index) => (
        <Animated.View
          key={`bar-${index + 1}`}
          style={{
            width: 3,
            height,
            borderRadius: 2,
            backgroundColor: still ? tokens.mutedForeground : tokens.foreground,
            transform: [{ scaleY: values[index] ?? 1 }],
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    alignSelf: "center",
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    marginTop: 8,
    paddingHorizontal: shape.row.paddingHorizontal,
  },
  card: { ...shape.card, gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  row: { minHeight: shape.circle.height, flexDirection: "row", alignItems: "center", gap: 8 },
  name: { ...typeScale.cardTitle, flex: 1, writingDirection: "auto" },
  signal: { width: 40, alignItems: "center" },
  waveform: { flexDirection: "row", alignItems: "center", gap: 3 },
  initial: { ...shape.circleCompact, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", justifyContent: "space-evenly", flexWrap: "wrap", gap: 8 },
  line: { ...typeScale.secondary, writingDirection: "auto", textAlign: "center" },
});
