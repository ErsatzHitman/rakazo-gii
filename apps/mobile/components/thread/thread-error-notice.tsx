import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useTransition } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useDateLocale } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import { RunErrorAction, RunErrorTextAction } from "../cards/run-error-actions";
import { NativeSymbol } from "../native/native-symbol";

/** A list item: its full height participates in scrolling above the composer. */
export function ThreadErrorNotice({
  error,
  summary,
  resetAt,
  onDetails,
  action,
  retry,
}: {
  error: string | null;
  summary: string | null;
  resetAt?: number;
  onDetails?: () => void;
  /** The one action that fixes the failure. */
  action?: { label: string; onPress: () => void } | null;
  /** Runs the failed reply again. */
  retry?: { onPress: () => void; busy: boolean } | null;
}) {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const tokens = useMobileTokens();
  const { fontScale } = useWindowDimensions();
  if (!error && !summary) return null;
  const upcomingReset =
    resetAt && resetAt > Date.now()
      ? t`Resets ${ph({
          date: new Intl.DateTimeFormat(dateLocale, {
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          }).format(resetAt),
        })}.`
      : null;
  const hasBody = (summary && error) || upcomingReset || action || retry || (summary && onDetails);
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      style={[styles.card, { backgroundColor: tokens.dangerBg, borderColor: tokens.dangerEdge }]}
    >
      <View style={styles.header}>
        <View style={styles.mark}>
          <NativeSymbol
            ios="exclamationmark.circle"
            android="alert-circle-outline"
            size={18}
            color={tokens.destructive}
          />
        </View>
        <Text style={[styles.headline, { color: tokens.destructive }]}>{summary ?? error}</Text>
      </View>
      {hasBody ? (
        <View style={[styles.body, fontScale < 1.3 && { marginStart: 40 }]}>
          {summary && error ? (
            <Text style={{ color: tokens.foreground, ...typeScale.caption }}>{error}</Text>
          ) : null}
          {upcomingReset ? (
            <Text style={{ color: tokens.foreground, ...typeScale.caption }}>{upcomingReset}</Text>
          ) : null}
          {action ? (
            <RunErrorAction label={action.label} onPress={action.onPress} />
          ) : retry ? (
            <RunErrorAction label={t`Try again`} onPress={retry.onPress} busy={retry.busy} />
          ) : null}
          {summary && onDetails ? (
            <RunErrorTextAction label={t`Details`} onPress={onDetails} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** A failed fetch, kept above the composer and outside both message lists. */
export function ThreadFetchErrorNotice({
  error,
  showingSaved,
  onRetry,
}: {
  onRetry?: () => Promise<void>;
  error: string | null;
  showingSaved: boolean;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [retrying, retry] = useTransition();
  if (!error) return null;
  const color = showingSaved ? tokens.warning : tokens.destructive;
  return (
    <View
      style={[
        styles.fetchNotice,
        { backgroundColor: showingSaved ? tokens.warningBg : tokens.dangerBg },
      ]}
    >
      <NativeSymbol
        ios={showingSaved ? "clock" : "exclamationmark.circle"}
        android={showingSaved ? "time-outline" : "alert-circle-outline"}
        size={16}
        color={color}
      />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[typeScale.caption, styles.fetchMessage, { color }]}
      >
        {showingSaved ? t`Couldn't refresh. Showing the last loaded messages.` : error}
      </Text>
      {showingSaved && onRetry ? (
        <RunErrorAction label={t`Retry sync`} onPress={() => retry(onRetry)} busy={retrying} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...shape.card, borderWidth: 1, padding: 16, marginTop: 12, gap: 8 },
  mark: { ...shape.option, width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  fetchNotice: {
    ...shape.card,
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  fetchMessage: { flexBasis: 150, flexGrow: 1, flexShrink: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  headline: { flex: 1, ...typeScale.cardTitle },
  body: { gap: 12 },
});
