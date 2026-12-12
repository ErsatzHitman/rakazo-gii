import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ComputerUpdate } from "@rakazo/contracts";
import { COMPUTER_UPDATE_STAGES } from "@rakazo/contracts";
import { computerUpdateNeedsAttention, computerUpdateStages } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { usePathname } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLiveStream } from "../../lib/api/roster-signals";
import { shape } from "../../lib/appearance/shape";
import { computerUpdates } from "../../lib/computers/computer-updates";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { useMobileTokens } from "../../lib/native/native";
import { GlassSurface } from "../native/glass-surface";
import { glassFallbackStyle } from "../native/glass-surface-style";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

export function ComputerUpdateProgress() {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const sides = useSheetPadding();
  const pathname = usePathname();
  const { updates, openId } = useSyncExternalStore(
    computerUpdates.subscribe,
    computerUpdates.getSnapshot,
  );
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  // The alert text is not announced when it appears, so each failure is announced here.
  const fail = () => {
    setError(true);
    AccessibilityInfo.announceForAccessibility(t`Could not complete action`);
  };
  const authenticated = !["/sign-in"].includes(pathname);
  useEffect(() => (authenticated ? computerUpdates.watch() : undefined), [authenticated]);
  // Updates are read only when the live stream signals, so it stays open wherever this shows.
  useLiveStream(authenticated);
  const labels = [
    t`Getting ready`,
    t`Saving your workspace`,
    t`Recreating the computer`,
    t`Restoring your workspace`,
    t`Reconnecting`,
  ];
  const title = (update: ComputerUpdate) =>
    computerUpdateNeedsAttention(update)
      ? update.action === "recover"
        ? t`Recovery failed`
        : t`Update failed`
      : update.action === "recover"
        ? update.mode === "team"
          ? t`Recovering Team Computer`
          : t`Recovering ${ph({ name: update.name })}’s Computer`
        : update.mode === "team"
          ? t`Updating Team Computer`
          : t`Updating ${ph({ name: update.name })}’s Computer`;
  const selected = updates.find((item) => item.id === openId);
  if (!authenticated) return null;
  return (
    <>
      <View pointerEvents="box-none" style={[styles.pills, { top: insets.top + 8 }]}>
        {updates.map((update) => (
          <PressableScale
            key={update.id}
            accessibilityRole="button"
            onPress={() => {
              setError(false);
              computerUpdates.open(update.id);
            }}
          >
            <GlassSurface style={styles.pill} fallbackStyle={glassFallbackStyle(tokens)}>
              {!computerUpdateNeedsAttention(update) ? (
                <ActivityIndicator color={tokens.foreground} />
              ) : null}
              <View style={styles.summary}>
                <Text numberOfLines={2} style={[styles.pillTitle, { color: tokens.foreground }]}>
                  {title(update)}
                </Text>
                <Text style={[styles.secondary, { color: tokens.mutedForeground }]}>
                  {labels[COMPUTER_UPDATE_STAGES.indexOf(update.stage)]}
                </Text>
              </View>
            </GlassSurface>
          </PressableScale>
        ))}
      </View>
      <Modal
        visible={Boolean(selected)}
        presentationStyle="pageSheet"
        animationType="slide"
        onRequestClose={() => computerUpdates.open(null)}
      >
        {selected ? (
          <ScrollView
            accessibilityViewIsModal
            contentContainerStyle={[
              styles.sheet,
              {
                paddingTop: sides.paddingTop + 12,
                paddingBottom: sides.paddingBottom + 24,
                paddingStart: shape.row.paddingHorizontal + sides.paddingStart,
                paddingEnd: shape.row.paddingHorizontal + sides.paddingEnd,
              },
            ]}
            style={{ flex: 1, backgroundColor: tokens.dialog }}
          >
            <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
              {title(selected)}
            </Text>
            {computerUpdateNeedsAttention(selected) ? (
              <Text style={[styles.body, { color: tokens.mutedForeground }]}>
                {selected.status === "interrupted"
                  ? t`Recovery is unavailable until the previous operation has stopped.`
                  : t`Recovery restores the last saved workspace. Unsaved work may be lost.`}
              </Text>
            ) : (
              computerUpdateStages(selected.action).map((stage, index) => {
                const current = computerUpdateStages(selected.action).indexOf(selected.stage);
                return (
                  <View key={stage} style={styles.step}>
                    {index === current ? (
                      <ActivityIndicator color={tokens.foreground} />
                    ) : (
                      <NativeSymbol
                        ios={index < current ? "checkmark.circle.fill" : "circle"}
                        android={index < current ? "checkmark-circle" : "ellipse-outline"}
                        size={20}
                        color={tokens.mutedForeground}
                      />
                    )}
                    <Text
                      accessibilityLiveRegion={index === current ? "polite" : "none"}
                      style={[
                        styles.body,
                        { color: index === current ? tokens.foreground : tokens.mutedForeground },
                      ]}
                    >
                      {labels[COMPUTER_UPDATE_STAGES.indexOf(stage)]}
                    </Text>
                  </View>
                );
              })
            )}
            {error ? (
              <Text accessibilityRole="alert" style={[styles.body, { color: tokens.destructive }]}>
                {t`Could not complete action`}
              </Text>
            ) : null}
            {selected.status === "failed" ? (
              <NativeActionButton
                label={t`Recover computer`}
                busy={busy}
                onPress={() => {
                  setBusy(true);
                  setError(false);
                  void computerUpdates
                    .start(selected.botId, "recover")
                    .catch(fail)
                    .finally(() => setBusy(false));
                }}
              />
            ) : null}
            <NativeActionButton
              label={selected.status === "failed" ? t`Dismiss` : t`Continue in Background`}
              prominence="secondary"
              fill
              onPress={() => {
                if (selected.status === "failed")
                  void computerUpdates.dismiss(selected.id).catch(fail);
                else computerUpdates.open(null);
              }}
            />
          </ScrollView>
        ) : null}
      </Modal>
    </>
  );
}
const styles = StyleSheet.create({
  pills: { position: "absolute", left: 16, right: 16, zIndex: 100, alignItems: "center", gap: 8 },
  pill: {
    ...shape.dialog,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  summary: { flexShrink: 1 },
  pillTitle: { ...typeScale.label, textAlign: "center" },
  secondary: { ...typeScale.footnote, textAlign: "center", marginTop: 2 },
  sheet: { gap: 16 },
  title: { ...typeScale.title },
  body: { flexShrink: 1, ...typeScale.body },
  step: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 28 },
});
