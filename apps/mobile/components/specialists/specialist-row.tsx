import type { Specialist, SpecialistStatus } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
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
      <View style={[styles.top, stacked && styles.stacked]}>
        <Text numberOfLines={2} style={styles.name}>
          {specialist.name}
        </Text>
        <SpecialistState status={specialist.status} />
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
    </PressableScale>
  );
}

/** A quiet state label, with emphasis when work needs attention. */
export function SpecialistState({ status }: { status: SpecialistStatus }) {
  const styles = useThemedStyles(createStyles);
  const tone = specialistTone(status);
  return (
    <View style={styles.state}>
      {tone === "failed" ? (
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
      paddingVertical: 12,
      gap: 4,
    },
    top: { flexDirection: "row", alignItems: "center", gap: 12 },
    stacked: { flexDirection: "column", alignItems: "flex-start", gap: 4 },
    name: { flexGrow: 1, flexShrink: 1, color: native.label, ...typeScale.cardTitle },
    task: { color: native.secondaryLabel, ...typeScale.secondary },
    progress: { color: native.secondaryLabel, ...typeScale.secondary },
    state: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      gap: 6,
    },
    dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
    word: { ...typeScale.label, flexShrink: 1, color: native.label },
    wordAttention: { fontWeight: typeScale.cardTitle.fontWeight },
  });
}
