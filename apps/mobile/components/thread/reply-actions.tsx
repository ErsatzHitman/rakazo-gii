import { useLingui } from "@lingui/react/macro";
import { Pressable, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** The quiet row under a finished reply: the actions its long-press menu already offers. */
export function ReplyActions({
  onCopy,
  onLike,
  liked,
}: {
  onCopy?: () => void;
  onLike?: () => void;
  liked: boolean;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const color = tokens.mutedForeground;
  return (
    <View style={{ flexDirection: "row", gap: 4, marginTop: 8, marginStart: -8 }}>
      {onCopy ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Copy`}
          hitSlop={4}
          onPress={onCopy}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <NativeSymbol
            ios="doc.on.doc"
            android="copy-outline"
            size={20}
            color={color}
            weight="regular"
          />
        </Pressable>
      ) : null}
      {onLike ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="👍"
          accessibilityState={{ selected: liked }}
          hitSlop={4}
          onPress={onLike}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <NativeSymbol
            ios={liked ? "hand.thumbsup.fill" : "hand.thumbsup"}
            android={liked ? "thumbs-up" : "thumbs-up-outline"}
            size={20}
            color={liked ? tokens.foreground : color}
            weight="regular"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
