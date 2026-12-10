import { t } from "@lingui/core/macro";
import { Pressable } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { NativeSymbol } from "../native/native-symbol";
export function ReplyDismissButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Cancel reply`}
      onPress={onPress}
      style={dimOnPress({ ...shape.circle, alignItems: "center", justifyContent: "center" })}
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
