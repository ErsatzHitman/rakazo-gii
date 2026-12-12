import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { HEADER_CONTROL_SIZE } from "../../../lib/native/native-controls";

export function createThreadHeaderStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    titleControl: { maxWidth: "100%", flexShrink: 1 },
    titleCapsule: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      maxWidth: 224,
      minHeight: HEADER_CONTROL_SIZE,
      paddingStart: 6,
      paddingEnd: 16,
      borderRadius: 999,
    },
    titleCapsuleFill: {
      backgroundColor: tokens.glassFill,
    },
    title: {
      // A long name gives way to the avatars beside it and ends in "…".
      flexShrink: 1,
      ...typeScale.cardTitle,
      color: tokens.foreground,
    },
    composerFill: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.glassStroke,
      backgroundColor: tokens.glassFill,
    },
  });
}
