import {
  AlertDialog,
  Host,
  OutlinedTextField,
  Text,
  TextButton,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { useLingui } from "@lingui/react/macro";
import { tokensForAppearance } from "@rakazo/ui-tokens";
import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { fonts } from "../../lib/appearance/fonts";
import { useResolvedAppearance } from "../../lib/native/native";
import type { NameDialogProps } from "./name-dialog";

export default function ComposeNameDialog({
  draft,
  error,
  saving,
  onChange,
  onSave,
  onClose,
}: NameDialogProps) {
  const { t } = useLingui();
  const scheme = useResolvedAppearance();
  const tokens = tokensForAppearance(scheme);
  const value = useNativeState(draft);
  const selection = useNativeState({ start: 0, end: draft.length });
  // The error shows under the field while focus stays on Save, so speak it when it appears.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  const buttonColors = {
    contentColor: tokens.link,
    disabledContentColor: tokens.mutedForeground,
  };
  return (
    <Host
      useViewportSizeMeasurement
      colorScheme={scheme}
      seedColor={tokens.primary}
      style={{ position: "absolute", width: 0, height: 0 }}
    >
      <AlertDialog
        onDismissRequest={onClose}
        colors={{ containerColor: tokens.dialog, titleContentColor: tokens.foreground }}
      >
        <AlertDialog.Title>
          <Text
            style={{ fontFamily: fonts.body, fontWeight: "600", fontSize: 22 }}
          >{t`Edit name`}</Text>
        </AlertDialog.Title>
        <AlertDialog.Text>
          <OutlinedTextField
            value={value}
            selection={selection}
            textStyle={{ fontFamily: fonts.body, fontSize: 16 }}
            autoFocus
            singleLine
            maxLength={80}
            enabled={!saving}
            isError={!!error}
            onValueChange={onChange}
            textSelectionColors={{
              handleColor: tokens.primary,
              backgroundColor: `${tokens.primary}33`,
            }}
            colors={{
              focusedTextColor: tokens.foreground,
              unfocusedTextColor: tokens.foreground,
              cursorColor: tokens.primary,
              focusedIndicatorColor: tokens.ring,
              unfocusedIndicatorColor: tokens.input,
              focusedLabelColor: tokens.link,
              unfocusedLabelColor: tokens.mutedForeground,
              errorIndicatorColor: tokens.destructive,
              errorLabelColor: tokens.destructive,
              errorSupportingTextColor: tokens.destructive,
              errorCursorColor: tokens.destructive,
            }}
            keyboardOptions={{ capitalization: "words", imeAction: "done" }}
            keyboardActions={{
              onDone: (text) => {
                if (!saving && text.trim()) onSave(text);
              },
            }}
          >
            <OutlinedTextField.Label>
              <Text style={{ fontFamily: fonts.body }}>{t`Name`}</Text>
            </OutlinedTextField.Label>
            {error ? (
              <OutlinedTextField.SupportingText>
                <Text>{error}</Text>
              </OutlinedTextField.SupportingText>
            ) : null}
          </OutlinedTextField>
        </AlertDialog.Text>
        <AlertDialog.ConfirmButton>
          <TextButton
            colors={buttonColors}
            enabled={!saving && !!draft.trim()}
            onClick={() => onSave(value.value)}
          >
            <Text style={{ fontFamily: fonts.body }}>{saving ? t`Saving…` : t`Save`}</Text>
          </TextButton>
        </AlertDialog.ConfirmButton>
        <AlertDialog.DismissButton>
          <TextButton colors={buttonColors} enabled={!saving} onClick={onClose}>
            <Text style={{ fontFamily: fonts.body }}>{t`Cancel`}</Text>
          </TextButton>
        </AlertDialog.DismissButton>
      </AlertDialog>
    </Host>
  );
}
