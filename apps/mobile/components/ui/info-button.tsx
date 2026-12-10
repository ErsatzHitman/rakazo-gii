import { useLingui } from "@lingui/react/macro";
import { Alert, Pressable } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { native } from "../../lib/native/native";
import { nativeTouchTarget } from "../../lib/native/native-controls";
import { NativeSymbol } from "../native/native-symbol";
export function InfoButton({ label, children }: { label: string; children: string }) {
  const { t } = useLingui();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`About ${label}`}
      accessibilityHint={children}
      onPress={() => Alert.alert(label, children)}
      style={dimOnPress({
        minWidth: nativeTouchTarget,
        minHeight: nativeTouchTarget,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <NativeSymbol
        ios="questionmark.circle"
        android="help-circle-outline"
        size={14}
        color={native.secondaryLabel}
      />
    </Pressable>
  );
}
