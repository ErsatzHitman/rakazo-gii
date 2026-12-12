import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useContext } from "react";
import { ScrollView, Text } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { CallKeyboardContext } from "../../lib/calls/call-keyboard-context";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useContentBottomInset } from "../../lib/layout/content-bottom-inset";
import { useSideInsets } from "../../lib/layout/side-insets";
import { useMobileTokens } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { FormField } from "../settings/form-field";

/** A Space has its own navigation header. The organization sheet sizes itself to this form. */
export function WorkspaceCreationForm({
  sheetTitle,
  action,
  placeholder,
  name,
  onChange,
  onSubmit,
  pending,
  error,
}: {
  sheetTitle?: string;
  action: string;
  placeholder?: string;
  name: string;
  onChange: (name: string) => void;
  onSubmit: () => void;
  pending: boolean;
  error: string | null;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const sides = useSideInsets();
  const bottom = useContentBottomInset();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  return (
    <ScrollView
      style={[
        sides,
        sheetTitle ? { flexGrow: 0 } : { flex: 1, backgroundColor: tokens.background },
      ]}
      contentInsetAdjustmentBehavior={sheetTitle ? "never" : "automatic"}
      automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{
        width: "100%",
        maxWidth: FORM_COLUMN_WIDTH,
        alignSelf: "center",
        paddingHorizontal: shape.row.paddingHorizontal,
        paddingTop: sheetTitle ? 28 : 16,
        paddingBottom: Math.max(24, bottom + 16),
        gap: 8,
      }}
    >
      {sheetTitle ? (
        <Text
          accessibilityRole="header"
          style={{ ...typeScale.title, color: tokens.foreground, marginBottom: 12 }}
        >
          {sheetTitle}
        </Text>
      ) : null}
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{ ...typeScale.label, color: tokens.mutedForeground }}
      >
        {t`Name`}
      </Text>
      <FormField
        accessibilityLabel={t`Name`}
        autoFocus
        editable={!pending}
        value={name}
        maxLength={60}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        returnKeyType="done"
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ ...typeScale.secondary, color: tokens.destructive }}
        >
          {error}
        </Text>
      ) : null}
      <NativeActionButton
        busy={pending}
        busyLabel={t`Creating…`}
        disabled={!name.trim() || pending}
        label={action}
        onPress={onSubmit}
        style={{ marginTop: 12 }}
      />
    </ScrollView>
  );
}
