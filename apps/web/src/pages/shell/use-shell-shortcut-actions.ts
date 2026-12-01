import type { Bot } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { hasOpenDialog } from "../../lib/platform/has-open-dialog";
import type { Panel } from "./right-panel-state";
import type { ShellOverlay } from "./shell-overlay-url";
import { findPanelAction, useShellShortcuts } from "./shell-shortcuts";
import { focusSidebarSearch } from "./sidebar/shell-sidebar";

/**
 * What each shell shortcut does, and the state the shortcuts open: the shortcut list, the chat's
 * find bar, the side panel for the open chat, and the composer's focus.
 */
export function useShellShortcutActions({
  botId,
  active,
  navigate,
  setCommandPaletteOpen,
  setOverlay,
  panel,
  setPanel,
  panelOverlays,
  computerOpen,
  isMobileSidebar,
  mobileSidebarOpen,
  setMobileSidebarOpen,
  sidebarCollapsed,
  setSidebarCollapsed,
  openSidebarSearch,
  modelShortcuts,
  refreshThread,
}: {
  /** The chat the route names. */
  botId: string | undefined;
  active: Bot | undefined;
  navigate: NavigateFunction;
  setCommandPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setOverlay: (overlay: ShellOverlay) => void;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  panelOverlays: boolean;
  computerOpen: boolean;
  isMobileSidebar: boolean;
  mobileSidebarOpen: boolean;
  setMobileSidebarOpen: Dispatch<SetStateAction<boolean>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  openSidebarSearch: () => void;
  modelShortcuts: {
    open: boolean;
    run: (shortcut: "model-picker" | "thinking-level") => boolean;
  };
  refreshThread: (botId: string) => Promise<unknown>;
}) {
  const chatPanelOpen =
    panel === "routines" ||
    panel === "pages" ||
    panel === "settings" ||
    panel === "routine" ||
    panel === "specialist";
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);
  // Matches belong to the chat they were found in.
  useEffect(() => setFindOpen(false), [botId]);
  const quoteShortcutRef = useRef<(() => boolean) | null>(null);
  const registerQuoteShortcut = useCallback((handler: (() => boolean) | null) => {
    quoteShortcutRef.current = handler;
  }, []);
  const focusComposer = useCallback(() => {
    const composer = document.querySelector<HTMLTextAreaElement>(
      'textarea[name="chat-message"]:not(:disabled)',
    );
    composer?.focus();
    return Boolean(composer);
  }, []);
  function toggleChatPanel() {
    if (chatPanelOpen) setPanel(null);
    else if (active) {
      setPanel("settings");
      // Refresh run/computer so Take control isn't stuck on a stale busyBotName.
      void bestEffort("refresh thread for chat panel", refreshThread(active.id));
    } else return false;
    return true;
  }
  useShellShortcuts({
    run: (shortcut) => {
      switch (shortcut.type) {
        case "command-menu":
          setCommandPaletteOpen((open) => !open);
          return true;
        case "shortcuts":
          setShortcutsOpen((open) => !open);
          return true;
        case "back":
        case "forward":
          void navigate(shortcut.type === "back" ? -1 : 1);
          return true;
      }
      // The full-screen computer covers the sidebar and takes the keyboard.
      if (computerOpen) return false;
      if (shortcut.type === "toggle-sidebar") {
        if (isMobileSidebar) setMobileSidebarOpen((open) => !open);
        else setSidebarCollapsed(!sidebarCollapsed);
        return true;
      }
      if (shortcut.type === "search") {
        if (isMobileSidebar) setMobileSidebarOpen(true);
        else if (sidebarCollapsed) setSidebarCollapsed(false);
        openSidebarSearch();
        focusSidebarSearch();
        return true;
      }
      // The open model list is a dialog too, but its own chords still close it or step its thinking.
      if (
        (shortcut.type === "model-picker" || shortcut.type === "thinking-level") &&
        modelShortcuts.open
      ) {
        return modelShortcuts.run(shortcut.type);
      }
      if (hasOpenDialog(document, true)) return false;
      switch (shortcut.type) {
        case "integrations":
          setOverlay({ kind: "integrations" });
          return true;
        case "chat-panel":
          // A form in the side panel (a routine) keeps its unsaved input.
          if (panel && !chatPanelOpen) return false;
          return toggleChatPanel();
        case "focus-composer":
          return focusComposer();
        case "model-picker":
        case "thinking-level":
          return modelShortcuts.run(shortcut.type);
        case "quote-selection":
          if (mobileSidebarOpen || (isMobileSidebar && panel)) return false;
          return quoteShortcutRef.current?.() ?? false;
        case "find":
          if (!active) return false;
          // The drawer makes the chat inert and a side panel can cover it, so either would hide
          // the bar. A panel holding a form keeps its input instead.
          {
            const action = findPanelAction(
              isMobileSidebar || panelOverlays,
              !!panel,
              chatPanelOpen,
            );
            if (action === "refuse") return false;
            if (action === "close-panel") setPanel(null);
          }
          setMobileSidebarOpen(false);
          setFindOpen(true);
          // A bar already open may have lost focus; a new one focuses itself as it mounts.
          requestAnimationFrame(() => {
            findInputRef.current?.focus();
            findInputRef.current?.select();
          });
          return true;
      }
      return false;
    },
    onTyping: () => {
      if (computerOpen || hasOpenDialog(document, true)) return;
      focusComposer();
    },
  });
  return {
    chatPanelOpen,
    toggleChatPanel,
    focusComposer,
    registerQuoteShortcut,
    shortcutsOpen,
    setShortcutsOpen,
    findOpen,
    setFindOpen,
    findInputRef,
  };
}
