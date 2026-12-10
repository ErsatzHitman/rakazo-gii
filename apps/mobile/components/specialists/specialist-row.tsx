import type { Specialist } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { androidRipple } from "../../lib/appearance/ripple";
import { native, useThemedStyles } from "../../lib/native/native";
import {
  specialistRowLines,
  specialistStatusWord,
  specialistTone,
  specialistToneColor,
} from "../../lib/specialists/specialists";

/** One specialist: its role and status word, then its task, then what it is doing now. */
export function SpecialistRow({
  specialist,
  onPress,
}: {
  specialist: Specialist;
  onPress: (specialist: Specialist) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const word = specialistStatusWord(specialist.status);
  const { task, progress } = specialistRowLines(specialist);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[specialist.name, word, task].filter(Boolean).join(", ")}
      android_ripple={androidRipple()}
      onPress={() => onPress(specialist)}
      style={({ pressed }) => [styles.row, pressed && Platform.OS !== "android" && styles.pressed]}
    >
      <View style={styles.top}>
        <Text style={styles.name}>{specialist.name}</Text>
        <Text
          style={[styles.status, { color: specialistToneColor(specialistTone(specialist.status)) }]}
        >
          {word}
        </Text>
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
    </Pressable>
  );
}

function createStyles() {
  return StyleSheet.create({
    row: {
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 4,
      minHeight: 56,
      borderBottomColor: native.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    pressed: { opacity: 0.55 },
    top: { flexDirection: "row", alignItems: "baseline", gap: 8 },
    name: { flex: 1, color: native.label, ...typeScale.cardTitle },
    status: { ...typeScale.caption },
    task: { color: native.secondaryLabel, ...typeScale.secondary },
    progress: { color: native.tertiaryLabel, ...typeScale.secondary },
  });
}
