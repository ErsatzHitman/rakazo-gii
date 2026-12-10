import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { HEADER_TITLE_MAX_FONT_SCALE } from "../../lib/native/native-controls";
import { PressableScale } from "../ui/pressable-scale";
import { GLASS_BUTTON_SIZE, GlassIconButton } from "./glass-icon-button";
import { GlassSurface } from "./glass-surface";

/**
 * The top bar of a modal sheet drawn in React Native, laid out like a native sheet's bar: a round
 * glass close on the leading edge, an optional centred title, and the sheet's action on the
 * trailing edge. Route sheets use native header items instead; this is for sheets opened in place
 * over a screen, which hold that screen's state (a text selection, an unsaved draft) and have no
 * navigation header.
 */
export function SheetBar({
  leading,
  title,
  trailing,
}: {
  leading?: ReactNode;
  title?: string;
  trailing?: ReactNode;
}) {
  const tokens = mobileTokens();
  return (
    <View style={styles.bar}>
      {title ? (
        <View pointerEvents="none" style={styles.titleFrame}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            maxFontSizeMultiplier={HEADER_TITLE_MAX_FONT_SCALE}
            style={[styles.title, { color: tokens.foreground }]}
          >
            {title}
          </Text>
        </View>
      ) : null}
      {leading ?? <View />}
      {trailing}
    </View>
  );
}

/** Closes or cancels the sheet. */
export function SheetBarClose({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <GlassIconButton
      accessibilityLabel={label}
      ios="xmark"
      android="close"
      disabled={disabled}
      onPress={onPress}
    />
  );
}

/** Returns to the sheet's previous page. */
export function SheetBarBack({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <GlassIconButton
      accessibilityLabel={label}
      ios="chevron.backward"
      android="chevron-back"
      onPress={onPress}
    />
  );
}

/**
 * Commits the sheet with its verb (Save, Quote) on an ink pill, like the native bar's prominent
 * item: a specific action reads more clearly as a word than as a checkmark.
 */
export function SheetBarConfirm({
  label,
  onPress,
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shows progress in place of the label, keeping the button's width. */
  busy?: boolean;
}) {
  const tokens = mobileTokens();
  // While busy it keeps the primary fill, so the spinner shows even when the draft it saves
  // has already been cleared.
  const dimmed = disabled && !busy;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={disabled || busy ? { disabled: true, busy } : undefined}
      disabled={disabled || busy}
      onPress={onPress}
      style={styles.confirm}
    >
      <GlassSurface
        tint={dimmed ? undefined : tokens.primary}
        style={styles.confirmFace}
        fallbackStyle={{ backgroundColor: dimmed ? tokens.muted : tokens.primary }}
      >
        <Text
          maxFontSizeMultiplier={HEADER_TITLE_MAX_FONT_SCALE}
          style={[
            styles.confirmLabel,
            { color: dimmed ? tokens.mutedForeground : tokens.primaryForeground },
            busy && styles.hidden,
          ]}
        >
          {label}
        </Text>
        {busy ? (
          <ActivityIndicator color={tokens.primaryForeground} style={styles.spinner} />
        ) : null}
      </GlassSurface>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: GLASS_BUTTON_SIZE + 20,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  titleFrame: {
    position: "absolute",
    top: 12,
    bottom: 8,
    start: 16 + GLASS_BUTTON_SIZE + 12,
    end: 16 + GLASS_BUTTON_SIZE + 12,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { ...typeScale.cardTitle },
  confirm: { height: GLASS_BUTTON_SIZE },
  confirmFace: {
    flex: 1,
    borderRadius: GLASS_BUTTON_SIZE / 2,
    paddingHorizontal: 18,
    justifyContent: "center",
  },
  confirmLabel: { ...typeScale.body, fontWeight: fontWeight.semibold },
  hidden: { opacity: 0 },
  spinner: { position: "absolute", start: 0, end: 0 },
});
