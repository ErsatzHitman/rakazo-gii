import type { Specialist, SpecialistStatus } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { stacksAtTextScale } from "../../lib/appearance/text-scale";
import { native, useThemedStyles } from "../../lib/native/native";
import {
  specialistRowLines,
  specialistStatusWord,
  specialistTone,
  specialistToneColor,
} from "../../lib/specialists/specialists";
import { PressableScale } from "../ui/pressable-scale";
import { RowTile } from "../ui/row-accessories";

/** A specialist's role, task, and latest progress. */
export function SpecialistRow({
  specialist,
  onPress,
}: {
  specialist: Specialist;
  onPress: (specialist: Specialist) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const stacked = stacksAtTextScale(useWindowDimensions().fontScale);
  const word = specialistStatusWord(specialist.status);
  const { task, progress } = specialistRowLines(specialist);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[specialist.name, word, task, progress].filter(Boolean).join(", ")}
      onPress={() => onPress(specialist)}
      style={styles.row}
    >
      <RowTile symbol={{ ios: "person.2", android: "people-outline" }} />
      <View style={styles.body}>
        <View style={[styles.top, stacked && styles.stacked]}>
          <Text numberOfLines={2} style={styles.name}>
            {specialist.name}
          </Text>
          <SpecialistState onCard status={specialist.status} />
        </View>
        {task ? (
          <Text numberOfLines={2} style={styles.task}>
            {task}
          </Text>
        ) : null}
        {progress ? (
          <Text numberOfLines={1} style={styles.progress}>
            {progress}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

/** A small status pill: a dot for work in motion or finished, and the word. */
export function SpecialistState({
  status,
  onCard,
}: {
  status: SpecialistStatus;
  /** The pill sits on a card, so it takes the page colour to stand out from it. */
  onCard?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const tone = specialistTone(status);
  const showsDot = tone === "working" || tone === "done" || tone === "failed";
  return (
    <View style={[styles.state, onCard && styles.stateOnCard]}>
      {showsDot ? (
        <View style={[styles.dot, { backgroundColor: specialistToneColor(tone) }]} />
      ) : null}
      <Text style={[styles.word, tone === "attention" && styles.wordAttention]}>
        {specialistStatusWord(status)}
      </Text>
    </View>
  );
}

const DOT = 7;

function createStyles() {
  return StyleSheet.create({
    row: {
      ...shape.row,
      ...shape.card,
      backgroundColor: mobileTokens().card,
      flexDirection: "row",
      alignItems: "flex-start",
      paddingVertical: 14,
      gap: 12,
      overflow: "hidden",
    },
    body: { flex: 1, gap: 4 },
    top: { flexDirection: "row", alignItems: "center", gap: 12 },
    stacked: { flexDirection: "column", alignItems: "flex-start", gap: 4 },
    name: { flexGrow: 1, flexShrink: 1, color: native.label, ...typeScale.cardTitle },
    task: { color: native.secondaryLabel, ...typeScale.secondary },
    progress: { color: native.tertiaryLabel, ...typeScale.label },
    state: {
      ...shape.pill,
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 4,
      backgroundColor: mobileTokens().muted,
    },
    stateOnCard: { backgroundColor: mobileTokens().background },
    dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
    word: { ...typeScale.label, flexShrink: 1, color: native.secondaryLabel },
    wordAttention: { color: native.label },
  });
}
