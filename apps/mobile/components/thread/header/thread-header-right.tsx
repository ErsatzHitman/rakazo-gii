import { t } from "@lingui/core/macro";
import type { NativeStackNavigationOptions } from "expo-router";
import { iosAtLeast } from "../../../lib/native/native-controls";
import { GlassIconButton } from "../../native/glass-icon-button";

/**
 * The conversation header's right side: the specialists while there are any. A native bar item
 * from iOS 26, a floating glass circle elsewhere.
 */
export function conversationHeaderRight({
  specialists,
}: {
  /** Opens the specialists; absent while the Chief of Staff has started none. */
  specialists?: () => void;
}): NativeStackNavigationOptions {
  const label = t`Specialists`;
  if (iosAtLeast(26)) {
    return {
      headerRight: undefined,
      unstable_headerRightItems: specialists
        ? () => [
            {
              type: "button" as const,
              label,
              accessibilityLabel: label,
              icon: { type: "sfSymbol" as const, name: "person.2" as const },
              onPress: specialists,
            },
          ]
        : undefined,
    };
  }
  return {
    unstable_headerRightItems: undefined,
    headerRight: specialists
      ? () => (
          <GlassIconButton
            accessibilityLabel={label}
            ios="person.2"
            android="people-outline"
            onPress={specialists}
          />
        )
      : undefined,
  };
}
