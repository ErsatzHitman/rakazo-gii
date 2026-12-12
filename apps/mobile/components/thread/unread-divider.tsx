import { useLingui } from "@lingui/react/macro";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

/** Marks where the messages the user hadn't seen yet begin. */
export function UnreadDivider({ afterSeparator = false }: { afterSeparator?: boolean }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const line = [styles.line, { backgroundColor: tokens.border }];
  return (
    <View
      accessibilityLabel={t`New messages`}
      accessible
      style={[styles.row, afterSeparator && { paddingTop: 0 }]}
    >
      <View style={line} />
      <Text
        style={[styles.label, { color: tokens.unread, backgroundColor: tokens.muted }]}
      >{t`New`}</Text>
      <View style={line} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 16, paddingBottom: 12 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  label: {
    ...shape.pill,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 4,
    ...typeScale.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
});
