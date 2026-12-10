import { iosAtLeast } from "../../lib/native/native-controls";

/** Keep content scrolling under the system bar while UIKit lays out and announces its title. */
export function floatingHeaderOptions() {
  if (!iosAtLeast(26)) return {};
  return {
    headerTransparent: true,
    headerBlurEffect: "systemMaterial" as const,
    headerShadowVisible: false,
  };
}

export function glassHeaderOptions(title: string) {
  return { ...floatingHeaderOptions(), title };
}
