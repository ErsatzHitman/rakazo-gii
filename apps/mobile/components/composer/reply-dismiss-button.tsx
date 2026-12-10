import { t } from "@lingui/core/macro";
import { Pressable } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { NativeSymbol } from "../native/native-symbol";
export function ReplyDismissButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Cancel reply`}
      onPress={onPress}
      hitSlop={8}
      style={dimOnPress()}
    >
      <NativeSymbol
        ios="xmark.circle.fill"
        android="close-circle"
        size={20}
        color={mobileTokens().mutedForeground}
      />
    </Pressable>
  );
}
