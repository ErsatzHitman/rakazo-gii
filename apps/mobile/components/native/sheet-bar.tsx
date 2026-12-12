import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { HEADER_TITLE_MAX_FONT_SCALE } from "../../lib/native/native-controls";
import { GLASS_BUTTON_SIZE, GlassIconButton } from "./glass-icon-button";
import { NativeActionButton } from "./native-action-button";

/**
 * The top bar of a modal sheet drawn in React Native, laid out like a native sheet's bar: a round
 * glass close on the leading edge, an optional title, and the sheet's action on the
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
      {leading}
      {title ? (
        <View style={styles.titleFrame}>
          <Text
            accessibilityRole="header"
            numberOfLines={2}
            maxFontSizeMultiplier={HEADER_TITLE_MAX_FONT_SCALE}
            style={[styles.title, { color: tokens.foreground }]}
          >
            {title}
          </Text>
        </View>
      ) : null}
      {trailing ? <View style={styles.action}>{trailing}</View> : null}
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
  /** Shows progress in place of the label. */
  busy?: boolean;
}) {
  return (
    <NativeActionButton
      label={label}
      disabled={disabled}
      busy={busy}
      onPress={onPress}
      size="bar"
      fill={false}
      style={{ alignSelf: "center", maxWidth: "100%" }}
    />
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: GLASS_BUTTON_SIZE + 20,
    gap: 12,
    paddingHorizontal: shape.row.paddingHorizontal,
    paddingTop: 12,
    paddingBottom: 8,
  },
  titleFrame: { flex: 1 },
  title: { ...typeScale.cardTitle },
  action: { flexShrink: 1, justifyContent: "center", minHeight: GLASS_BUTTON_SIZE },
});
