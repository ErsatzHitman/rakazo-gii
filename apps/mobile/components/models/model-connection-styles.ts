import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { native } from "../../lib/native/native";

/** Styles shared by the model connection screen and its parts. */
export function createModelsStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: native.page,
    },
    centered: {
      alignItems: "center",
      justifyContent: "center",
    },
    content: {
      width: "100%",
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 40,
      gap: 12,
    },
    secondary: {
      color: native.secondaryLabel,
      ...typeScale.secondary,
      paddingHorizontal: 4,
    },
    /** A label above a field, lined up with the text inside it. */
    sectionTitle: {
      color: native.secondaryLabel,
      ...typeScale.label,
      paddingStart: 16,
      marginTop: 8,
    },
    card: {
      ...shape.card,
      backgroundColor: native.groupedCell,
      overflow: "hidden",
    },
    providerCopy: {
      flex: 1,
    },
    statusRow: {
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      gap: 12,
      marginTop: 12,
    },
    modelRow: {
      ...shape.row,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    modelRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderTopColor: native.separator,
    },
    modelRowChoice: {
      flex: 1,
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    modelLabel: {
      flex: 1,
      color: native.label,
      ...typeScale.body,
    },
    singleRow: {
      borderBottomWidth: 0,
    },
    hint: {
      color: native.secondaryLabel,
      ...typeScale.caption,
      marginTop: 4,
    },
    textActionTarget: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
    textAction: {
      color: native.label,
      ...typeScale.secondary,
      fontWeight: "600",
      paddingHorizontal: 4,
      paddingVertical: 10,
    },
    oauthCard: {
      ...shape.card,
      backgroundColor: native.groupedCell,
      padding: 20,
      gap: 12,
      marginTop: 4,
    },
    code: {
      color: native.label,
      fontFamily: "monospace",
      fontSize: 28,
      lineHeight: 36,
      letterSpacing: 4,
      textAlign: "center",
      paddingVertical: 4,
    },
    nestedInput: {
      // The OAuth card is already a fill; the page color keeps the field visible on it.
      backgroundColor: native.page,
    },
    keySection: {
      marginTop: 4,
      gap: 8,
    },
    keyInput: {
      ...shape.field,
      backgroundColor: native.groupedCell,
      borderWidth: fieldFocusRing,
      borderColor: "transparent",
      color: native.label,
      paddingHorizontal: 16,
      paddingVertical: 12,
      fontSize: 17,
    },
    error: {
      color: tokens.destructive,
      ...typeScale.secondary,
      paddingHorizontal: 4,
    },
    disabled: {
      opacity: 0.45,
    },
    pressed: {
      opacity: 0.7,
    },
  });
}
