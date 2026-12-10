import { t } from "@lingui/core/macro";
import { Platform } from "react-native";

/** What to allow when the device cannot transcribe: Android asks only for the microphone. */
export function speechAccessHint(): string {
  return Platform.OS === "android"
    ? t`Allow the microphone in Settings, or connect a voice provider that transcribes.`
    : t`Allow speech recognition in Settings, or connect a voice provider that transcribes.`;
}
