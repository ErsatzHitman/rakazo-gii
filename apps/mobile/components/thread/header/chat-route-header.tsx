import type { NativeStackNavigationOptions } from "expo-router";
import { threadEdgeOptions } from "../../../lib/thread/scroll/thread-edges";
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
