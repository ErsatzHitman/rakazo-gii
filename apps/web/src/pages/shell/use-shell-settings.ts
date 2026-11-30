import type { Space } from "@rakazo/contracts";
import { useEffect, useRef } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import type { SettingsSection, ShellOverlay } from "./shell-overlay-url";

/** Opening settings and the space they edit. */
export function useShellSettings({
  overlay,
  setOverlay,
  spaces,
  currentSpaceId,
  initialBotsLoaded,
}: {
  overlay: ShellOverlay;
  setOverlay: (overlay: ShellOverlay) => void;
  spaces: Space[];
  currentSpaceId: string | null;
  initialBotsLoaded: boolean;
}) {
  // null: settings follow the space the app is showing.
  const settingsSpaceId = overlay?.kind === "settings" ? overlay.spaceId : null;
  const settingsSpace =
    spaces.find((space) => space.id === (settingsSpaceId ?? currentSpaceId)) ?? null;
  // Never fall back to another space's settings when the edited space goes away.
  const settingsSpaceGone = initialBotsLoaded && settingsSpaceId !== null && !settingsSpace;
  useEffect(() => {
    if (settingsSpaceGone) setOverlay(null);
  }, [settingsSpaceGone]);

  function openSettings(section: SettingsSection = "general", spaceId: string | null = null) {
    setOverlay({ kind: "settings", section, spaceId });
  }
  // Space-scoped sections bind their own rpc client to this space, so another
  // space's settings open in place without switching the app or reloading.
  function openSpaceSettings(spaceId: string) {
    openSettings("space", spaceId);
  }
  // The app menu owns Cmd+, because macOS takes it before the page sees a keydown.
  const openSettingsRef = useRef(openSettings);
  openSettingsRef.current = openSettings;
  useEffect(() => desktopBridge()?.settings?.onOpen(() => openSettingsRef.current("general")), []);

  return {
    settingsSpaceId,
    settingsSpace,
    openSettings,
    openSpaceSettings,
  };
}
