import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { lazy, Suspense, useState } from "react";
import type { TextInputProps } from "react-native";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { isNameDialogAvailable } from "../../lib/native/name-dialog-available";
import { useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { PressableScale } from "./pressable-scale";

const DIALOG_MARGIN = 24;

const ComposeNameDialog = lazy(() => import("./name-dialog-compose"));

export type NameDialogProps = {
  draft: string;
  error: string | null;
  saving: boolean;
  onChange: (value: string) => void;
  onSave: (value: string) => void;
  onClose: () => void;
};

export function NameDialog(props: NameDialogProps) {
  const fallback = <FallbackNameDialog {...props} />;
  if (Platform.OS !== "android" || !isNameDialogAvailable()) return fallback;
  return (
    <Suspense fallback={null}>
      <ComposeNameDialog {...props} />
    </Suspense>
  );
}

function FallbackNameDialog({ draft, error, saving, onChange, onSave, onClose }: NameDialogProps) {
  const { t } = useLingui();
  return (
    <TextFieldDialog
      title={t`Edit name`}
      label={t`Name`}
      submitLabel={t`Save`}
      value={draft}
      error={error}
      saving={saving}
      input={{ autoComplete: "name", maxLength: 80, selectTextOnFocus: true }}
      onChange={onChange}
      onSubmit={onSave}
      onClose={onClose}
    />
  );
}

/** A single-field dialog for platforms without a system text prompt. */
export function TextFieldDialog({
  title,
  label,
  submitLabel,
  value,
  error,
  saving,
  input,
  extraAction,
  onChange,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  submitLabel: string;
  value: string;
  error: string | null;
  saving: boolean;
  input?: Omit<TextInputProps, "value" | "onChangeText">;
  /** One more action, offered as a link under the field. */
  extraAction?: { label: string; onPress: () => void };
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const appearance = useResolvedAppearance();
  const sides = useSheetPadding();
  const [focused, setFocused] = useState(false);
  const disabled = saving || !value.trim();
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[
          styles.overlay,
          {
            paddingLeft: DIALOG_MARGIN + sides.paddingLeft,
            paddingRight: DIALOG_MARGIN + sides.paddingRight,
          },
        ]}
      >
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View accessibilityViewIsModal style={styles.dialog}>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{label}</Text>
            <View
              style={[styles.field, focused && styles.fieldFocused, !!error && styles.fieldError]}
            >
              <TextInput
                accessibilityLabel={label}
                autoFocus
                editable={!saving}
                returnKeyType="done"
                keyboardAppearance={appearance}
                cursorColor={mobileTokens().foreground}
                {...input}
                onFocus={(event) => {
                  setFocused(true);
                  input?.onFocus?.(event);
                }}
                onBlur={(event) => {
                  setFocused(false);
                  input?.onBlur?.(event);
                }}
                onChangeText={onChange}
                onSubmitEditing={() => {
                  if (!disabled) onSubmit(value);
                }}
                style={styles.input}
                value={value}
              />
            </View>
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            {extraAction ? (
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                hitSlop={8}
                onPress={extraAction.onPress}
                style={dimOnPress(styles.link)}
              >
                <Text style={[styles.linkText, saving && styles.disabled]}>
                  {extraAction.label}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.actions}>
            <PressableScale
              accessibilityRole="button"
              disabled={saving}
              onPress={onClose}
              style={[styles.action, styles.cancel, saving && styles.disabled]}
            >
              <Text numberOfLines={1} style={styles.cancelText}>
                {t`Cancel`}
              </Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => onSubmit(value)}
              style={[styles.action, styles.submit, disabled && styles.disabled]}
            >
              <Text numberOfLines={1} style={styles.submitText}>
                {submitLabel}
              </Text>
            </PressableScale>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      padding: DIALOG_MARGIN,
      backgroundColor: tokens.overlay,
    },
    dialog: {
      ...shape.dialog,
      width: "100%",
      maxWidth: 420,
      padding: 24,
      gap: 20,
      backgroundColor: tokens.dialog,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.glassStroke,
    },
    title: { ...typeScale.headline, color: tokens.foreground },
    fieldGroup: { gap: 8 },
    label: { ...typeScale.label, color: tokens.mutedForeground, paddingStart: 4 },
    field: {
      ...shape.field,
      justifyContent: "center",
      backgroundColor: tokens.card,
      // Reserved so the ring never moves the text.
      borderWidth: fieldFocusRing,
      borderColor: "transparent",
    },
    fieldFocused: { borderColor: tokens.foreground },
    fieldError: { borderColor: tokens.destructive },
    input: {
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 12,
      fontSize: typeScale.body.fontSize,
      color: tokens.foreground,
    },
    error: { ...typeScale.caption, color: tokens.destructive, paddingStart: 4 },
    link: { alignSelf: "flex-start", minHeight: 32, justifyContent: "center", paddingStart: 4 },
    linkText: { ...typeScale.secondary, fontWeight: "500", color: tokens.foreground },
    actions: { flexDirection: "row", gap: 10 },
    action: {
      ...shape.pill,
      flex: 1,
      minHeight: 48,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    cancel: { backgroundColor: tokens.secondary },
    submit: { backgroundColor: tokens.primary },
    cancelText: { ...typeScale.body, fontWeight: "600", color: tokens.foreground },
    submitText: { ...typeScale.body, fontWeight: "600", color: tokens.primaryForeground },
    disabled: { opacity: 0.4 },
  });
}
