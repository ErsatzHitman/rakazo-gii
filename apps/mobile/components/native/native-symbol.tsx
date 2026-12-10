import Ionicons from "@react-native-vector-icons/ionicons";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import type { AndroidSymbol, SFSymbol, SymbolWeight } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import type { ColorValue } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

const decorative = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

type IconName = ComponentProps<typeof Ionicons>["name"];

// Shared icon roles also carry these names for clients that use the vector icon set.
const materialSymbols: Partial<Record<IconName, AndroidSymbol>> = {
  add: "add",
  "alert-circle": "error",
  "alert-circle-outline": "error",
  "arrow-undo": "reply",
  "arrow-undo-outline": "reply",
  "arrow-up": "arrow_upward",
  attach: "attach_file",
  "business-outline": "business",
  "calendar-outline": "calendar_today",
  card: "credit_card",
  "card-outline": "credit_card",
  "cash-outline": "payments",
  "chatbox-outline": "chat",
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
  "cloud-offline-outline": "cloud_off",
  "cloud-outline": "cloud",
  "construct-outline": "build",
  "cube-outline": "deployed_code",
  "desktop-outline": "desktop_windows",
  "document-outline": "draft",
  "document-text-outline": "description",
  "documents-outline": "file_copy",
  "download-outline": "download",
  "ellipse-outline": "radio_button_unchecked",
  "ellipsis-horizontal": "more_horiz",
  "expand-outline": "open_in_full",
  "extension-puzzle-outline": "extension",
  "eye-off-outline": "visibility_off",
  "eye-outline": "visibility",
  "flash-outline": "bolt",
  "flask-outline": "science",
  "folder-open-outline": "folder_open",
  "folder-outline": "folder",
  "gift-outline": "redeem",
  "globe-outline": "public",
  "grid-outline": "grid_view",
  "hardware-chip-outline": "memory",
  "heart-outline": "favorite",
  help: "help",
  "help-circle-outline": "help",
  "images-outline": "photo_library",
  "key-outline": "key",
  "keypad-outline": "keyboard",
  "laptop-outline": "laptop",
  "layers-outline": "layers",
  "link-outline": "link",
  "list-outline": "list",
  "lock-closed-outline": "lock",
  "lock-open": "lock_open",
  "mail-outline": "mail",
  "mic-outline": "mic",
  "notifications-off": "notifications_off",
  "open-outline": "open_in_new",
  pause: "pause",
  pencil: "edit",
  people: "group",
  "people-outline": "group",
  "person-add-outline": "person_add",
  "person-circle-outline": "account_circle",
  "person-outline": "person",
  "phone-portrait-outline": "smartphone",
  play: "play_arrow",
  "pulse-outline": "graphic_eq",
  "remove-circle-outline": "remove_circle",
  search: "search",
  "search-outline": "search",
  "settings-outline": "settings",
  "share-outline": "share",
  "share-social-outline": "share",
  "shield-checkmark-outline": "verified_user",
  "sparkles-outline": "auto_awesome",
  "star-outline": "star",
  stop: "stop",
  "stop-outline": "stop",
  "time-outline": "schedule",
  "videocam-outline": "videocam",
  "volume-high-outline": "volume_up",
  "wallet-outline": "account_balance_wallet",
  warning: "warning",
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
  const tint = color ?? tokens.foreground;
  return (
    <SymbolView
      {...decorative}
      name={{
        ios: ios as SFSymbol,
        android: typeof android === "string" ? materialSymbols[android] : undefined,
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
