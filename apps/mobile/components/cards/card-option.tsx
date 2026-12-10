import type { ColorTokens } from "@rakazo/ui-tokens";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { AccessibilityState, ViewProps } from "react-native";
import { ActivityIndicator, Text, View } from "react-native";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

const KEY_CAP = 26;

/**
 * One answer inside a card: a radius-14 row lifted off the card, with the option's key-cap letter
 * where it has one. The chosen answer keeps its row and gains an ink ring and a check; the rest
 * fade back once an answer exists.
 */
export function CardOption({
  tokens,
  label,
  letter,
  chosen = false,
  faded = false,
  busy = false,
  disabled,
  accessibilityState,
  accessibilityActions,
  onAccessibilityAction,
  testID,
  onPress,
}: {
  tokens: ColorTokens;
  label: string;
  letter?: string;
  chosen?: boolean;
  /** Another answer was picked, or the card is waiting on one: the row steps back. */
  faded?: boolean;
  busy?: boolean;
  disabled?: boolean;
  accessibilityState?: AccessibilityState;
  accessibilityActions?: ViewProps["accessibilityActions"];
  onAccessibilityAction?: ViewProps["onAccessibilityAction"];
  testID?: string;
  onPress: () => void;
}) {
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      disabled={disabled}
      onPress={onPress}
      style={{
        ...shape.option,
        alignItems: "center",
        flexDirection: "row",
        gap: 12,
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: tokens.glassFill,
        // The ring's width is held at rest, so choosing never shifts the label.
        borderWidth: fieldFocusRing,
        borderColor: chosen ? tokens.foreground : "transparent",
        opacity: faded ? 0.55 : 1,
      }}
    >
      {letter ? (
        <View
          style={{
            alignItems: "center",
            justifyContent: "center",
            width: KEY_CAP,
            height: KEY_CAP,
            borderRadius: 8,
            borderCurve: "continuous",
            backgroundColor: chosen ? tokens.primary : tokens.card,
          }}
        >
          <Text
            style={{
              ...typeScale.label,
              fontWeight: fontWeight.semibold,
              color: chosen ? tokens.primaryForeground : tokens.mutedForeground,
            }}
          >
            {letter}
          </Text>
        </View>
      ) : null}
      <Text style={{ ...typeScale.body, flex: 1, color: tokens.foreground }}>{label}</Text>
      {busy ? (
        <ActivityIndicator size="small" color={tokens.mutedForeground} />
      ) : chosen ? (
        <NativeSymbol ios="checkmark" android="checkmark" size={16} color={tokens.foreground} />
      ) : null}
    </PressableScale>
  );
}
