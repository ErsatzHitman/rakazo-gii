import type { MenuAction } from "@expo/ui/community/menu";
import { Text } from "@expo/ui/jetpack-compose";
import { rotate, semantics, width } from "@expo/ui/jetpack-compose/modifiers";
import type { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import glyphs from "@react-native-vector-icons/ionicons/glyphmaps/Ionicons.json";
import material from "@react-native-vector-icons/material-design-icons/glyphmaps/MaterialDesignIcons.json";
import { isLoaded } from "expo-font";
import type { SFSymbol } from "expo-symbols";
import { useWindowDimensions } from "react-native";
import { iconSize } from "../../lib/appearance/shape";

// Share the installed icon font with Compose. Its Icon view only accepts image assets.
export const menuFont = {
  Ionicons: require("@react-native-vector-icons/ionicons/fonts/Ionicons.ttf"),
  MaterialDesignIcons: require("@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf"),
};
type MenuIconName = IoniconsIconName | "pin-off-outline";
const icons: Partial<Record<SFSymbol, MenuIconName>> = {
  "arrow.down": "arrow-down",
  "arrow.up": "arrow-up",
  "arrow.up.right.square": "open-outline",
  "arrow.triangle.branch": "git-branch-outline",
  brain: "bulb-outline",
  "building.2": "business-outline",
  camera: "camera-outline",
  checkmark: "checkmark",
  "checkmark.circle": "checkmark-circle-outline",
  "checkmark.shield": "shield-checkmark-outline",
  "chevron.left.forwardslash.chevron.right": "code-slash",
  circle: "ellipse-outline",
  "circle.lefthalf.filled": "contrast-outline",
  creditcard: "card-outline",
  desktopcomputer: "desktop-outline",
  doc: "document-outline",
  "doc.on.doc": "copy-outline",
  envelope: "mail-outline",
  "exclamationmark.circle": "alert-circle-outline",
  eye: "eye-outline",
  gearshape: "settings-outline",
  globe: "globe-outline",
  key: "key-outline",
  link: "link-outline",
  lock: "lock-closed-outline",
  "mappin.and.ellipse": "location-outline",
  "minus.circle": "remove-circle-outline",
  network: "git-network-outline",
  pencil: "pencil-outline",
  person: "person-outline",
  "person.badge.key": "person-circle-outline",
  "person.badge.minus": "person-remove-outline",
  "photo.on.rectangle": "images-outline",
  pin: "pin-outline",
  "pin.slash": "pin-off-outline",
  plus: "add",
  power: "power-outline",
  "server.rack": "server-outline",
  "slider.horizontal.3": "options-outline",
  sparkles: "sparkles-outline",
  "square.and.arrow.down": "download-outline",
  "square.and.arrow.up": "share-outline",
  "square.stack": "layers-outline",
  terminal: "terminal-outline",
  trash: "trash-outline",
  xmark: "close",
  "xmark.circle": "close-circle-outline",
};

export function MenuIcon({ name, color }: { name: MenuIconName; color: string }) {
  const { fontScale } = useWindowDimensions();
  const isPin = name === "pin-outline" || name === "pin-off-outline";
  const fontFamily = isPin ? "MaterialDesignIcons" : "Ionicons";
  if (!isLoaded(fontFamily)) return null;
  return (
    <Text
      color={color}
      modifiers={[width(26), semantics({ contentDescription: "" }), ...(isPin ? [rotate(36)] : [])]}
      style={{
        fontFamily,
        fontSize: iconSize.row / Math.max(1, fontScale),
        lineHeight: 26 / Math.max(1, fontScale),
        textAlign: "center",
      }}
    >
      {String.fromCodePoint(isPin ? material[name] : glyphs[name])}
    </Text>
  );
}

export function actionIcon(image: MenuAction["image"], destructive?: boolean) {
  return (
    (typeof image === "string" && icons[image]) ||
    (destructive ? "remove-circle-outline" : "ellipse-outline")
  );
}
