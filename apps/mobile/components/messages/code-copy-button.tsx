import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { bestEffort } from "@rakazo/logging/best-effort";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Pressable } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

const COPIED_MS = 2000;

export function CodeCopyButton({ code }: { code: string }) {
  return <ChatCopyButton text={code} kind="code" />;
}

export function ChatCopyButton({ text, kind }: { text: string; kind: "code" | "reply" }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const code = kind === "code";
  // A second successful tap restarts the confirmation for the same text.
  const [confirmation, setConfirmation] = useState<{ text: string } | null>(null);
  const copied = confirmation?.text === text;
  useTimeout(() => setConfirmation(null), confirmation ? COPIED_MS : null, confirmation);
  const copy = async () => {
    const success = await bestEffort("copy chat text", Clipboard.setStringAsync(text));
    setConfirmation(success ? { text } : null);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Copied` : code ? t`Copy code` : t`Copy`}
      onPress={copy}
      style={dimOnPress({
        ...shape.circle,
        alignItems: code ? "flex-end" : "center",
        // Align with the code block's 12pt inset.
        paddingRight: code ? 12 : 0,
        justifyContent: "center",
      })}
    >
      <NativeSymbol
        ios={copied ? "checkmark" : "doc.on.doc"}
        android={copied ? "checkmark" : "copy-outline"}
        size={code ? 16 : 20}
        weight={code || copied ? "medium" : "regular"}
        color={copied ? tokens.foreground : tokens.mutedForeground}
      />
    </Pressable>
  );
}
