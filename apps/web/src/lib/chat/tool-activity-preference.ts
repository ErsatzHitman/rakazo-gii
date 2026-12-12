import { TOOL_ACTIVITY_STORAGE_KEY } from "@rakazo/chat-ui/tool-activity";
import { createStoredPreference } from "../preferences/stored-preference";

export { TOOL_ACTIVITY_STORAGE_KEY };

/** Show activity on first use. A saved opt-out always wins. */
export function normalizeToolActivityEnabled(raw: string | null | undefined): boolean {
  return raw == null || raw.trim().toLowerCase() === "on";
}

export const toolActivityPreference = createStoredPreference({
  key: TOOL_ACTIVITY_STORAGE_KEY,
  parse: normalizeToolActivityEnabled,
  serialize: (enabled) => (enabled ? "on" : "off"),
});
