import { StyleSheet } from "react-native";
import { mobileTokens } from "../appearance/appearance";
import { groupedPageContent } from "../layout/adaptive-layout";
import { native } from "../native/native";

/** The grouped page the settings hub and its General and Account pages share. */
export function createSettingsPageStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: native.groupedPage,
    },
    content: {
      ...groupedPageContent,
      flexGrow: 1,
    },
    compactContent: {
      paddingHorizontal: 8,
    },
    section: {
      gap: 7,
    },
    error: {
      color: tokens.destructive,
      fontSize: 15,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
  });
}
