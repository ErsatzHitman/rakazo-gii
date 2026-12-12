import { useLingui } from "@lingui/react/macro";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { typeScale } from "@rakazo/ui-tokens";
import { lazy, Suspense, useMemo, useState } from "react";
import type { TextInputProps } from "react-native";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { isNameDialogAvailable } from "../../lib/native/name-dialog-available";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

const DIALOG_MARGIN = shape.row.paddingHorizontal;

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
  allowEmpty = false,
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
  /** Clearing an optional profile value is a valid edit. */
  allowEmpty?: boolean;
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
  const tokens = useMobileTokens();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const appearance = useResolvedAppearance();
  const sides = useSheetPadding();
  const [focused, setFocused] = useState(false);
  const disabled = saving || (!allowEmpty && !value.trim());
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          styles.overlay,
          {
            paddingTop: Math.max(sides.paddingTop, DIALOG_MARGIN),
            paddingBottom: Math.max(sides.paddingBottom, DIALOG_MARGIN),
            paddingStart: DIALOG_MARGIN + sides.paddingStart,
            paddingEnd: DIALOG_MARGIN + sides.paddingEnd,
          },
        ]}
      >
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          disabled={saving}
        />
        <View accessibilityViewIsModal style={styles.dialog}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            <View style={styles.fieldGroup}>
              {label !== title ? <Text style={styles.label}>{label}</Text> : null}
              <View
                style={[styles.field, focused && styles.fieldFocused, !!error && styles.fieldError]}
              >
                <TextInput
                  accessibilityLabel={label}
                  autoFocus
                  editable={!saving}
                  returnKeyType="done"
                  keyboardAppearance={appearance}
                  cursorColor={tokens.primary}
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
              <NativeActionButton
                label={submitLabel}
                disabled={disabled}
                busy={saving}
                busyLabel={t`Saving…`}
                onPress={() => onSubmit(value)}
              />
              <NativeActionButton
                label={t`Cancel`}
                prominence="quiet"
                disabled={saving}
                onPress={onClose}
                fill
                style={styles.cancel}
              />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(tokens: ColorTokens) {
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
      flexShrink: 1,
      overflow: "hidden",
      backgroundColor: tokens.dialog,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.glassStroke,
    },
    content: { padding: 20, gap: 16 },
    title: { ...typeScale.headline, color: tokens.foreground },
    fieldGroup: { gap: 8 },
    label: { ...typeScale.label, color: tokens.mutedForeground, paddingStart: 4 },
    field: {
      ...shape.field,
      justifyContent: "center",
      backgroundColor: tokens.card,
      // Reserved so the ring never moves the text.
      borderWidth: fieldFocusRing,
      borderColor: tokens.input,
    },
    fieldFocused: { borderColor: tokens.ring },
    fieldError: { borderColor: tokens.destructive },
    input: {
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 12,
      fontSize: typeScale.body.fontSize,
      color: tokens.foreground,
    },
    error: { ...typeScale.caption, color: tokens.destructive, paddingStart: 4 },
    link: {
      alignSelf: "flex-start",
      minHeight: shape.circle.height,
      justifyContent: "center",
      paddingStart: 4,
    },
    linkText: { ...typeScale.secondary, fontWeight: "500", color: tokens.link },
    actions: { gap: 4 },
    cancel: { minHeight: shape.circle.height, justifyContent: "center" },
    disabled: { opacity: 0.4 },
  });
}
