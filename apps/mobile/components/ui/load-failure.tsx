import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

/** A failed refresh alongside content that can still be used. */
export function LoadFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.notice}>
      <Text accessibilityRole="alert" style={styles.message}>
        {message}
      </Text>
      <NativeActionButton
        label={t`Retry`}
        fill={false}
        prominence="secondary"
        size="bar"
        style={styles.retry}
        onPress={onRetry}
      />
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    notice: {
      ...shape.card,
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingVertical: 12,
      backgroundColor: native.groupedCell,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 12,
    },
    message: {
      ...typeScale.secondary,
      color: native.label,
      flexBasis: 168,
      flexGrow: 1,
      flexShrink: 1,
    },
    retry: { maxWidth: "100%" },
  });
}
