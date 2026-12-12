import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useMobileTokens } from "../../lib/native/native";
import {
  getVoicePlaybackState,
  pauseVoicePlayback,
  resumeVoicePlayback,
  stopVoicePlayback,
  subscribeVoicePlayback,
} from "../../lib/voice/voice";
import { GlassIconButton } from "../native/glass-icon-button";
import { NativeSymbol } from "../native/native-symbol";

/**
 * Pause / Resume / Stop for a reply that is being spoken. Rendered only while
 * something is speaking or paused, as a normal block in the layout so it never
 * covers the message list or composer, and it follows the user across screens
 * because playback state, including who is speaking, lives in `lib/voice`.
 */
export function VoicePlayerBar({
  style,
}: {
  style?: { marginTop?: number; marginBottom?: number; marginHorizontal?: number };
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const playback = useSyncExternalStore(subscribeVoicePlayback, getVoicePlaybackState);
  if (playback.status === "idle") return null;

  const speakerColor = playback.speaker?.color ?? tokens.foreground;
  const paused = playback.status === "paused";

  return (
    <View style={[styles.dock, style]}>
      <View style={[styles.bar, { backgroundColor: tokens.card }]}>
        <NativeSymbol ios="waveform" android="pulse-outline" size={22} color={speakerColor} />
        <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>
          {playback.speaker?.name || t`Bot`}
        </Text>
        {paused || playback.canPause ? (
          <GlassIconButton
            accessibilityLabel={paused ? t`Play` : t`Pause`}
            onPress={paused ? resumeVoicePlayback : pauseVoicePlayback}
            ios={paused ? "play.fill" : "pause.fill"}
            android={paused ? "play" : "pause"}
            size={shape.circleCompact.width}
            color={tokens.primaryForeground}
            tint={tokens.primary}
            fallbackStyle={{ backgroundColor: tokens.primary }}
          />
        ) : null}
        <GlassIconButton
          accessibilityLabel={t`Stop`}
          onPress={stopVoicePlayback}
          ios="stop.fill"
          android="stop"
          size={shape.circleCompact.width}
          fallbackStyle={{ backgroundColor: tokens.glassFill }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: shape.row.paddingHorizontal,
  },
  bar: {
    ...shape.card,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingStart: shape.row.paddingHorizontal,
    paddingEnd: 10,
  },
  name: { ...typeScale.cardTitle, flex: 1, writingDirection: "auto" },
});
