import type { NativeStackNavigationOptions } from "expo-router";
import { Platform } from "react-native";
import { threadEdgeOptions } from "../../../lib/thread/scroll/thread-edges";
import { ChatHeaderTitle } from "./chat-header-title";

/** Install the identity once, so an interactive back gesture keeps the outgoing screen's title. */
export function chatRouteHeader(route: { key?: string }): NativeStackNavigationOptions {
  const identity = () => <ChatHeaderTitle routeKey={route.key ?? ""} />;
  return {
    ...threadEdgeOptions(),
    ...(Platform.OS === "ios"
      ? {
          headerTitle: "",
          headerBackVisible: true,
          headerBlurEffect: "systemMaterial",
          unstable_headerLeftItems: () => [
            { type: "custom", element: identity(), hidesSharedBackground: true },
          ],
        }
      : { headerTitleAlign: "left", headerTitle: identity }),
  };
}
