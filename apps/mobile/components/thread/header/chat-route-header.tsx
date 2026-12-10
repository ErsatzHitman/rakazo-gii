import type { NativeStackNavigationOptions } from "expo-router";
import { iosAtLeast } from "../../../lib/native/native-controls";
import { openDrawer } from "../../../lib/navigation/drawer";
import { threadEdgeOptions } from "../../../lib/thread/scroll/thread-edges";
import { GlassIconButton } from "../../native/glass-icon-button";
import { ChatHeaderTitle } from "./chat-header-title";

/**
 * The conversation's header as its route declares it when the screen is created, before the
 * conversation has rendered: the title capsule, in its final place from the first frame of the
 * screen. The open conversation feeds the title its data and sets the buttons on the right.
 */
export function chatRouteHeader(route: { key?: string }): NativeStackNavigationOptions {
  return {
    headerTitleAlign: "center",
    ...threadEdgeOptions(),
    headerTitle: () => <ChatHeaderTitle routeKey={route.key ?? ""} />,
  };
}

/** The leading button of the signed-in conversation, once a menu is ready to open. */
export function drawerHeaderOptions(label: string | null): NativeStackNavigationOptions {
  if (label === null) return { headerLeft: undefined, unstable_headerLeftItems: undefined };
  if (iosAtLeast(26)) {
    return {
      unstable_headerLeftItems: () => [
        {
          type: "button",
          label,
          accessibilityLabel: label,
          identifier: "drawer-open",
          icon: { type: "sfSymbol", name: "line.3.horizontal" },
          onPress: openDrawer,
        },
      ],
    };
  }
  return {
    headerLeft: () => (
      <GlassIconButton
        accessibilityLabel={label}
        testID="drawer-open"
        ios="line.3.horizontal"
        android="menu-outline"
        haptic
        onPress={openDrawer}
      />
    ),
  };
}
