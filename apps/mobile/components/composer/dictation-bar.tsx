import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import type { ComposerDictationStatus } from "../../lib/composer/composer-dictation";
import { useMobileTokens } from "../../lib/native/native";
import { ComposerCircleButton } from "./composer-circle-button";

const BAR_WIDTH = 3;
const BAR_GAP = 3;
const MAX_HEIGHT = 20;

type LevelSource = (listener: (level: number) => void) => () => void;

/** The composer's controls while it dictates: discard, the live mic level, stop, then `children`. */
export function DictationBar({
  status,
  onLevel,
  onCancel,
  onStop,
  children,
}: {
  status: Exclude<ComposerDictationStatus, "idle">;
  onLevel: LevelSource;
  onCancel: () => void;
  onStop: () => void;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  const { t } = useLingui();
  const transcribing = status === "transcribing";
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
      <ComposerCircleButton
        label={t`Cancel dictation`}
        ios="xmark"
        android="close"
        glyphSize={15}
        onPress={onCancel}
      />
      {transcribing ? <View style={{ flex: 1 }} /> : <DictationLevels onLevel={onLevel} />}
      {transcribing ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t`Transcribing…`}
          accessibilityLiveRegion="polite"
          style={{ ...shape.circle, alignItems: "center", justifyContent: "center" }}
        >
          <ActivityIndicator size="small" color={tokens.composerMuted} />
        </View>
      ) : (
        <ComposerCircleButton
          label={t`Stop dictating`}
          ios="stop.fill"
          android="stop"
          glyphSize={13}
          onPress={onStop}
        />
      )}
      {children}
    </View>
  );
}

/**
 * The microphone's recent loudness as a row of bars, newest on the trailing end; the slots not
 * yet heard are dots, so a silent mic still shows it is open.
 */
function DictationLevels({ onLevel }: { onLevel: LevelSource }) {
  const tokens = useMobileTokens();
  const [slots, setSlots] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(
    () =>
      onLevel((level) => {
        setLevels((previous) => [...previous, level].slice(-Math.max(slots, 1)));
      }),
    [onLevel, slots],
  );
  const shown = levels.slice(-slots);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) =>
        setSlots(Math.floor((event.nativeEvent.layout.width + BAR_GAP) / (BAR_WIDTH + BAR_GAP)))
      }
      style={{
        flex: 1,
        height: MAX_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: BAR_GAP,
        overflow: "hidden",
      }}
    >
      {Array.from({ length: slots }, (_, index) => {
        const level = shown[index - (slots - shown.length)];
        return (
          <View
            key={index}
            style={{
              width: BAR_WIDTH,
              height: level === undefined ? BAR_WIDTH : Math.max(BAR_WIDTH, level * MAX_HEIGHT),
              borderRadius: BAR_WIDTH / 2,
              backgroundColor:
                level === undefined ? tokens.composerMuted : tokens.composerForeground,
            }}
          />
        );
      })}
    </View>
  );
}
