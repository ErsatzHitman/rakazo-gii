import { useLingui } from "@lingui/react/macro";
import { Pressable } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { native } from "../../lib/native/native";
import { NativeSymbol } from "./native-symbol";
export function SheetCloseButton({ onPress }: { onPress: () => void }) {
  const { t } = useLingui();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Close`}
      onPress={onPress}
      style={dimOnPress({
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <NativeSymbol ios="xmark" android="close" size={22} color={native.label} />
    </Pressable>
  );
}
