import { Pressable, StyleSheet } from "react-native";
import { useMobileTokens } from "../../lib/native/native";
import { nativeTouchTarget } from "../../lib/native/native-controls";
import { NativeSymbol } from "../native/native-symbol";

export type ScrollToBottomButtonProps = {
  accessibilityLabel: string;
  onPress: () => void;
};

export function ScrollToBottomButtonFallback({
  accessibilityLabel,
  onPress,
}: ScrollToBottomButtonProps) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      android_ripple={{ color: tokens.accent, borderless: true, radius: nativeTouchTarget / 2 }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: tokens.card,
          borderColor: tokens.border,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <NativeSymbol ios="chevron.down" android="chevron-down" size={20} color={tokens.foreground} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: nativeTouchTarget,
    height: nativeTouchTarget,
    borderRadius: nativeTouchTarget / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
});
