import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { createAudioPlayer } from "expo-audio";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AppState,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  Vibration,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { errorText } from "../../lib/api/user-error";
import { shape } from "../../lib/appearance/shape";
import { stacksAtTextScale } from "../../lib/appearance/text-scale";
import { useCallSession } from "../../lib/calls/call-session";
import {
  getIncomingCall,
  respondToMobileCall,
  subscribeIncomingCalls,
  usesNativeIncomingCallRingtone,
} from "../../lib/calls/incoming-calls";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { useMobileTokens } from "../../lib/native/native";
import { activateVoiceAudio } from "../../lib/voice/voice";
import { BotAvatar } from "../bots/bot-avatar";
import { NativeActionButton } from "../native/native-action-button";

export function IncomingCall() {
  const incoming = useSyncExternalStore(subscribeIncomingCalls, getIncomingCall, getIncomingCall);
  const active = useCallSession();
  const tokens = useMobileTokens();
  const sides = useSheetPadding();
  const { top } = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const { t } = useLingui();
  const [busy, setBusy] = useState<"answer" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = incoming?.incomingCall.callId;
  useEffect(() => {
    setError(null);
    if (!id || active || usesNativeIncomingCallRingtone()) return;
    const player = createAudioPlayer(require("../../assets/sounds/warm-start.m4a"));
    player.loop = true;
    let disposed = false;
    let playSeq = 0;
    const play = () => {
      const seq = ++playSeq;
      if (AppState.currentState === "active") {
        void activateVoiceAudio()
          .then(() => {
            if (!disposed && seq === playSeq) player.play();
          })
          .catch(() => undefined);
        Vibration.vibrate([0, 400, 300, 400, 1500], true);
      } else {
        player.pause();
        Vibration.cancel();
      }
    };
    play();
    const subscription = AppState.addEventListener("change", play);
    return () => {
      disposed = true;
      subscription.remove();
      // Not remove(): on Android that leaves the looping player running until garbage collection.
      player.release();
      Vibration.cancel();
    };
  }, [id, active]);
  if (!incoming || active) return null;
  const respond = async (action: "answer" | "decline") => {
    setBusy(action);
    setError(null);
    try {
      await respondToMobileCall(incoming, action);
    } catch (error) {
      setError(errorText(error, t`Something went wrong. Try again.`));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      // Back must not reject the call; only Decline does.
      onRequestClose={() => {}}
    >
      <ScrollView
        accessibilityViewIsModal
        style={{ backgroundColor: tokens.background }}
        contentContainerStyle={[styles.screen, sides, { paddingTop: top + 12 }]}
      >
        <View style={styles.column}>
          <View style={styles.caller}>
            <BotAvatar
              identity={incoming.id}
              color={incoming.color}
              avatarSet={incoming.avatarSet}
              size={height < 480 ? shape.circleLarge.width : 112}
              motion="live"
            />
            <Text
              accessibilityRole="header"
              numberOfLines={3}
              style={[styles.name, { color: tokens.foreground }]}
            >
              {incoming.name}
            </Text>
          </View>
          {error ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: tokens.destructive }]}>
              {error}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <View style={[styles.action, stacksAtTextScale(fontScale) && styles.wide]}>
              <NativeActionButton
                label={t`Decline`}
                icon={{ ios: "phone.down.fill", android: { material: "phone-hangup" } }}
                prominence="destructive"
                disabled={busy !== null}
                busy={busy === "decline"}
                onPress={() => void respond("decline")}
              />
            </View>
            <View style={[styles.action, stacksAtTextScale(fontScale) && styles.wide]}>
              <NativeActionButton
                label={t`Answer`}
                icon={{ ios: "phone.fill", android: "call" }}
                disabled={busy !== null}
                busy={busy === "answer"}
                onPress={() => void respond("answer")}
              />
            </View>
          </View>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: "center" },
  column: {
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    flexGrow: 1,
    gap: 16,
    paddingHorizontal: shape.row.paddingHorizontal,
    paddingBottom: 24,
  },
  caller: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    paddingVertical: 16,
  },
  name: { ...typeScale.display, writingDirection: "auto", textAlign: "center" },
  error: { ...typeScale.secondary, textAlign: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  action: { flexBasis: 156, flexGrow: 1, flexShrink: 1 },
  wide: { flexBasis: "100%" },
});
