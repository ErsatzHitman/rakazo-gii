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
      hitSlop={7}
      style={dimOnPress({
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: native.fillPressed,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <NativeSymbol ios="xmark" android="close" size={13} color={native.secondaryLabel} />
    </Pressable>
  );
}
