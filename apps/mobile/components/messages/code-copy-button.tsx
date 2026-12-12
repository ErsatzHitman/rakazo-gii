import { useLingui } from "@lingui/react/macro";
import { Pressable } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { useCopyFeedback } from "../../lib/native/use-copy-feedback";
import { NativeSymbol } from "../native/native-symbol";

export function CodeCopyButton({ code }: { code: string }) {
  return <ChatCopyButton text={code} kind="code" />;
}

export function ChatCopyButton({ text, kind }: { text: string; kind: "code" | "reply" }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const code = kind === "code";
  const { copiedKey, copy } = useCopyFeedback();
  const copied = copiedKey === text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Copied` : code ? t`Copy code` : t`Copy`}
      onPress={() => void copy(text, text)}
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
