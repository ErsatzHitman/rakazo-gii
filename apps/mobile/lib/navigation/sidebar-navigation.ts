import type { Href } from "expo-router";
import { closeDrawer } from "./drawer";

type SidebarRouter = {
  push: (href: Href) => void;
  dismissTo: (href: Href) => void;
};

/**
 * Open a place from the menu. The slide-over closes and pushes. Beside the conversation the
 * stack is always the conversation and the place, so back always returns to the conversation.
 */
export function openFromSidebar(
  router: SidebarRouter,
  target: {
    /** Where it goes, or null for the open conversation. */
    href: Href | null;
    persistent: boolean;
    pathname: string;
  },
) {
  const { href, persistent, pathname } = target;
  if (!persistent) {
    closeDrawer();
    if (href) router.push(href);
    return;
  }
  if (!href) {
    if (pathname !== "/") router.dismissTo("/");
    return;
  }
  const hrefPath = typeof href === "string" ? href : href.pathname;
  if (pathname === hrefPath) return;
  if (pathname !== "/") router.dismissTo("/");
  router.push(href);
}
