import Ionicons from "@react-native-vector-icons/ionicons";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import type { AndroidSymbol, SFSymbol, SymbolWeight } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import type { ColorValue } from "react-native";
import { useWindowDimensions } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

const decorative = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

type IconName = ComponentProps<typeof Ionicons>["name"];

// Shared icon roles also carry these names for clients that use the vector icon set.
const materialSymbols: Partial<Record<IconName, AndroidSymbol>> = {
  add: "add",
  "alert-circle-outline": "error",
  "arrow-up": "arrow_upward",
  attach: "attach_file",
  "calendar-outline": "calendar_today",
  "chatbubble-outline": "chat_bubble",
  "chatbubbles-outline": "forum",
  checkmark: "check",
  "checkmark-circle": "check_circle",
  "chevron-back": "chevron_left",
  "chevron-down": "expand_more",
  "chevron-expand": "unfold_more",
  "chevron-forward": "chevron_right",
  close: "close",
  "close-circle": "cancel",
  "cube-outline": "deployed_code",
  "desktop-outline": "desktop_windows",
  "document-outline": "draft",
  "document-text-outline": "description",
  "ellipsis-horizontal": "more_horiz",
  "extension-puzzle-outline": "extension",
  "folder-outline": "folder",
  "grid-outline": "grid_view",
  "key-outline": "key",
  "laptop-outline": "laptop",
  "mic-outline": "mic",
  "open-outline": "open_in_new",
  "people-outline": "group",
  "person-circle-outline": "account_circle",
  play: "play_arrow",
  "pulse-outline": "graphic_eq",
  search: "search",
  "search-outline": "search",
  "settings-outline": "settings",
  "share-social-outline": "share",
  "shield-checkmark-outline": "verified_user",
  stop: "stop",
  "time-outline": "schedule",
  "videocam-outline": "videocam",
  "warning-outline": "warning",
};

export function NativeSymbol({
  ios,
  android,
  size = 18,
  color,
  weight = "medium",
}: {
  ios: string;
  /** An Ionicons name, or a Material Design icon for glyphs Ionicons lacks. */
  android:
    | ComponentProps<typeof Ionicons>["name"]
    | { material: ComponentProps<typeof MaterialDesignIcons>["name"] };
  size?: number;
  weight?: SymbolWeight;
  color?: ColorValue;
}) {
  const tokens = useMobileTokens();
  const { fontScale } = useWindowDimensions();
  const tint = color ?? tokens.foreground;
  return (
    <SymbolView
      {...decorative}
      name={{
        ios: ios as SFSymbol,
        // Expo scales its Android glyph inside a fixed box. The vector fallback keeps its size.
        android:
          fontScale === 1 && typeof android === "string" ? materialSymbols[android] : undefined,
      }}
      size={size}
      tintColor={tint}
      weight={weight}
      resizeMode="scaleAspectFit"
      fallback={
        // The glyph is a font character: a screen reader would read it into the row's name.
        typeof android === "string" ? (
          <Ionicons name={android} size={size} color={tint} {...decorative} />
        ) : (
          <MaterialDesignIcons name={android.material} size={size} color={tint} {...decorative} />
        )
      }
    />
  );
}
