import { TOOL_ACTIVITY_STORAGE_KEY } from "@rakazo/chat-ui/tool-activity";
import { useSyncExternalStore } from "react";
import { createDeviceBooleanPreference } from "../composer/device-boolean-preference";

const preference = createDeviceBooleanPreference(TOOL_ACTIVITY_STORAGE_KEY, true);
export const { load: loadToolActivityPreference, set: setToolActivityPreference } = preference;

export function useToolActivityPreference() {
  return useSyncExternalStore(preference.subscribe, preference.get, preference.get);
}
