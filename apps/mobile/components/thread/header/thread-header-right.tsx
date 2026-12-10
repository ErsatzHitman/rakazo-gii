import type { MenuAction } from "@expo/ui/community/menu";
import { MenuView } from "@expo/ui/community/menu";
import { t } from "@lingui/core/macro";
import type { NativeStackHeaderItemMenu, NativeStackNavigationOptions } from "expo-router";
import { Pressable, View } from "react-native";
import { dimOnPress } from "../../../lib/appearance/press";
import { useResolvedAppearance } from "../../../lib/native/native";
import { iosAtLeast, nativeTouchTarget } from "../../../lib/native/native-controls";
import { NativeSymbol } from "../../native/native-symbol";
export type ConversationMenu = {
  label: string;
  actions: readonly MenuAction[];
  onAction: (id: string) => void;
};

const headerTarget = {
  width: nativeTouchTarget,
  height: nativeTouchTarget,
  alignItems: "center",
  justifyContent: "center",
} as const;

type MenuItems = NativeStackHeaderItemMenu["menu"]["items"];

/** The same actions as a native bar menu: an inline group becomes a section. */
function menuItems(actions: readonly MenuAction[], onAction: (id: string) => void): MenuItems {
  return actions.map((action) =>
    action.subactions
      ? {
          type: "submenu" as const,
          label: action.title,
          inline: action.displayInline,
          items: menuItems(action.subactions, onAction),
        }
      : {
          type: "action" as const,
          label: action.title,
          ...(typeof action.image === "string"
            ? { icon: { type: "sfSymbol" as const, name: action.image } }
            : {}),
          ...(action.state ? { state: action.state } : {}),
          onPress: () => onAction(action.id ?? ""),
        },
  ) as MenuItems;
}

/**
 * The conversation header's right side: the specialists button while there are any, then the
 * account menu. Native bar items from iOS 26, a button and a native popup menu elsewhere.
 */
export function conversationHeaderRight({
  specialists,
  menu,
  color,
}: {
  /** Opens the specialists; absent while the Chief of Staff has started none. */
  specialists?: () => void;
  menu: ConversationMenu;
  color: string;
}): NativeStackNavigationOptions {
  const label = t`Specialists`;
  if (iosAtLeast(26)) {
    return {
      headerRight: undefined,
      unstable_headerRightItems: () => [
        ...(specialists
          ? [
              {
                type: "button" as const,
                label,
                accessibilityLabel: label,
                icon: { type: "sfSymbol" as const, name: "person.2" as const },
                onPress: specialists,
              },
            ]
          : []),
        {
          type: "menu" as const,
          label: menu.label,
          accessibilityLabel: menu.label,
          icon: { type: "sfSymbol" as const, name: "person.crop.circle" as const },
          menu: { items: menuItems(menu.actions, menu.onAction) },
        },
      ],
    };
  }
  return {
    unstable_headerRightItems: undefined,
    headerRight: () => (
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {specialists ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={specialists}
            style={dimOnPress(headerTarget)}
          >
            <NativeSymbol ios="person.2" android="people-outline" size={21} color={color} />
          </Pressable>
        ) : null}
        <AccountMenu menu={menu} color={color} />
      </View>
    ),
  };
}

function AccountMenu({ menu, color }: { menu: ConversationMenu; color: string }) {
  const colorScheme = useResolvedAppearance();
  return (
    <MenuView
      actions={[...menu.actions]}
      colorScheme={colorScheme}
      onPressAction={({ nativeEvent }) => menu.onAction(nativeEvent.event)}
    >
      {/* A sized trigger: an unsized one can collapse to zero width on some Android builds. */}
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={menu.label}
        style={headerTarget}
      >
        <NativeSymbol
          ios="person.crop.circle"
          android="person-circle-outline"
          size={21}
          color={color}
        />
      </View>
    </MenuView>
  );
}
