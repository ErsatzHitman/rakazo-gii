import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import { Alert, Platform, Pressable, Text } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { lengthLimitMessage, promptText } from "../../lib/dialogs/text-prompt";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { TextFieldDialog } from "../ui/name-dialog";

/**
 * Edits one line of text: the system prompt on iOS (Alert.prompt is iOS-only), a small dialog
 * elsewhere. `ask` opens it on a value; Save hands back the trimmed text.
 */
export function useTextEditDialog(
  label: string,
  maxLength: number,
): {
  ask: (value: string, onCommit: (next: string) => void) => void;
  dialog: ReactNode;
} {
  const { t } = useLingui();
  const [asked, setAsked] = useState<{
    draft: string;
    onCommit: (next: string) => void;
  } | null>(null);
  function commit(next: string, onCommit: (next: string) => void) {
    const trimmed = next.trim();
    if (trimmed.length > maxLength) {
      if (Platform.OS === "ios") prompt(next, onCommit, lengthLimitMessage(maxLength));
      return;
    }
    setAsked(null);
    onCommit(trimmed);
  }
  function prompt(value: string, onCommit: (next: string) => void, message?: string) {
    promptText(Alert, {
      title: label,
      message,
      value,
      onSave: (next) => commit(next ?? value, onCommit),
    });
  }
  function ask(value: string, onCommit: (next: string) => void) {
    if (Platform.OS === "ios") prompt(value, onCommit);
    else setAsked({ draft: value, onCommit });
  }
  const dialog =
    Platform.OS !== "ios" && asked ? (
      <TextFieldDialog
        title={label}
        label={label}
        submitLabel={t`Save`}
        allowEmpty
        input={{ maxLength }}
        value={asked.draft}
        error={null}
        saving={false}
        onChange={(draft) => setAsked({ ...asked, draft })}
        onSubmit={(draft) => commit(draft, asked.onCommit)}
        onClose={() => setAsked(null)}
      />
    ) : null;
  return { ask, dialog };
}

export function ProfileEditDialog({
  value,
  label,
  editLabel,
  maxLength,
  large = false,
  icon,
  onCommit,
}: {
  value: string;
  label: string;
  editLabel: string;
  maxLength: number;
  large?: boolean;
  icon?: "plus";
  onCommit: (value: string) => Promise<void>;
}) {
  const tokens = useMobileTokens();
  const edit = useTextEditDialog(label, maxLength);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={editLabel}
        style={dimOnPress({
          minHeight: 44,
          justifyContent: icon ? "center" : large ? "flex-end" : "flex-start",
          maxWidth: "100%",
          minWidth: icon ? 44 : undefined,
          alignItems: icon ? "flex-end" : undefined,
        })}
        onPress={() => edit.ask(value, (next) => void onCommit(next))}
      >
        {icon ? (
          <NativeSymbol ios="plus" android="add" size={18} color={tokens.mutedForeground} />
        ) : (
          <Text
            style={{
              ...(large ? typeScale.title : typeScale.caption),
              textAlign: "center",
              color: large ? tokens.foreground : tokens.mutedForeground,
            }}
          >
            {value}
          </Text>
        )}
      </Pressable>
      {edit.dialog}
    </>
  );
}
