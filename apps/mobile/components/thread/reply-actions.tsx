import { Pressable, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { ChatCopyButton } from "../messages/code-copy-button";
import { NativeSymbol } from "../native/native-symbol";

const actionStyle = dimOnPress({ ...shape.circle, alignItems: "center", justifyContent: "center" });

/** The quiet row under a finished reply: the actions its long-press menu already offers. */
export function ReplyActions({
  copyText,
  onLike,
  liked,
}: {
  copyText: string;
  onLike?: () => void;
  liked: boolean;
}) {
  const tokens = useMobileTokens();
  return (
    <View style={{ flexDirection: "row", marginStart: -12 }}>
      {copyText ? <ChatCopyButton kind="reply" text={copyText} /> : null}
      {onLike ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="👍"
          accessibilityState={{ selected: liked }}
          onPress={onLike}
          style={actionStyle}
        >
          <NativeSymbol
            ios={liked ? "hand.thumbsup.fill" : "hand.thumbsup"}
            android={liked ? "thumbs-up" : "thumbs-up-outline"}
            size={20}
            color={liked ? tokens.foreground : tokens.mutedForeground}
            weight="regular"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
