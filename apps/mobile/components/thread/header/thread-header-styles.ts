import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { nativeTouchTarget } from "../../../lib/native/native-controls";

export function createThreadHeaderStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    identity: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: nativeTouchTarget,
      minWidth: nativeTouchTarget,
    },
    title: {
      // A long name gives way to the avatars beside it and ends in "…".
      flexShrink: 1,
      ...typeScale.cardTitle,
      color: tokens.foreground,
    },
    composerFill: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.input,
      backgroundColor: tokens.card,
    },
  });
}
