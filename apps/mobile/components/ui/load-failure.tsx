import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { useDateLocale } from "../../lib/i18n/i18n";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";

/** A failed refresh alongside content that can still be used. */
export function LoadFailure({
  message,
  lastSyncedAt,
  onRetry,
}: {
  message: string;
  lastSyncedAt: number;
  onRetry: () => void;
}) {
  const locale = useDateLocale();
  const lastSync =
    lastSyncedAt > 0
      ? new Date(lastSyncedAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })
      : null;
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.notice}>
      <View accessible accessibilityRole="alert" style={styles.message}>
        <View style={styles.header}>
          <NativeSymbol
            ios="clock"
            android="time-outline"
            size={16}
            color={mobileTokens().warning}
          />
          <Text style={styles.label}>{t`May be out of date`}</Text>
        </View>
        <Text style={styles.detail}>{message}</Text>
        {lastSync ? <Text style={styles.time}>{t`Last sync: ${lastSync}`}</Text> : null}
      </View>
      <NativeActionButton
        label={t`Retry sync`}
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
  const tokens = mobileTokens();
  return StyleSheet.create({
    notice: {
      ...shape.card,
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingVertical: 12,
      backgroundColor: tokens.warningBg,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 12,
    },
    header: { flexDirection: "row", alignItems: "center", gap: 8 },
    label: { ...typeScale.label, color: tokens.warning, flexShrink: 1 },
    time: { ...typeScale.caption, color: tokens.warning },
    detail: { ...typeScale.secondary, color: native.label },
    message: {
      gap: 4,
      flexBasis: 168,
      flexGrow: 1,
      flexShrink: 1,
    },
    retry: { maxWidth: "100%" },
  });
}
