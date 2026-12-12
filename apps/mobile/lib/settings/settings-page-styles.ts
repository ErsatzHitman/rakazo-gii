import { StyleSheet } from "react-native";
import { mobileTokens } from "../appearance/appearance";
import { native } from "../native/native";
import { settingsPageContent } from "./settings-page-layout";

/** The grouped page the settings hub and its General and Account pages share. */
export function createSettingsPageStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: native.groupedPage,
    },
    content: {
      ...settingsPageContent,
      flexGrow: 1,
    },
    compactContent: {
      paddingHorizontal: 12,
    },
    section: {
      gap: 8,
    },
    error: {
      color: tokens.destructive,
      fontSize: 15,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
  });
}
