import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import type { NativeStackNavigationOptions } from "expo-router";
import { useNavigation } from "expo-router";
import { I18nManager } from "react-native";
import { native } from "../../lib/native/native";
import { iosAtLeast } from "../../lib/native/native-controls";
import { GlassIconButton } from "./glass-icon-button";
import { NativeActionButton } from "./native-action-button";

/*
 * The header of a pushed screen or route sheet where the bar has no Liquid Glass items (Android,
 * iOS before 26): a circular glass back or close on the leading edge, a centred semibold title,
 * and the trailing action as a pill, on a bar the colour of the canvas. iOS 26 keeps its native
 * bar items.
 */

/** Returns to the previous screen: this route's own back, unless `onPress` says otherwise. */
export function GlassBackButton({ label, onPress }: { label?: string; onPress?: () => void }) {
  const { t } = useLingui();
  const navigation = useNavigation();
  return (
    <GlassIconButton
      accessibilityLabel={label ?? t`Back`}
      ios="chevron.backward"
      // Ionicons do not mirror themselves; the back chevron points toward the reading start.
      android={I18nManager.isRTL ? "chevron-forward" : "chevron-back"}
      onPress={onPress ?? (() => navigation.goBack())}
    />
  );
}

/** Closes a presented sheet or modal: this route's own back, unless `onPress` says otherwise. */
export function GlassCloseButton({
  label,
  onPress,
  disabled,
}: {
  label?: string;
  onPress?: () => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const navigation = useNavigation();
  return (
    <GlassIconButton
      accessibilityLabel={label ?? t`Close`}
      ios="xmark"
      android="close"
      disabled={disabled}
      onPress={onPress ?? (() => navigation.goBack())}
    />
  );
}

/**
 * The stack's default header where there are no Liquid Glass bar items: a glass back circle when
 * the route can go back, and the title centred at 17pt semibold. Hardware back and the iOS edge
 * swipe stay with the native stack.
 */
export function fallbackHeaderOptions(): NativeStackNavigationOptions {
  return {
    headerTitleAlign: "center",
    headerTitleStyle: {
      fontSize: typeScale.cardTitle.fontSize,
      fontWeight: typeScale.cardTitle.fontWeight,
    },
    headerBackVisible: false,
    headerLeft: ({ canGoBack }) => (canGoBack ? <GlassBackButton /> : null),
  };
}

/**
 * A route presented as a sheet or modal (`presented`) closes with a glass close circle instead of
 * the back chevron. iOS 26 keeps the native sheet header.
 */
export function presentedHeaderOptions(presented: boolean): NativeStackNavigationOptions {
  if (!presented || iosAtLeast(26)) return {};
  return { headerBackVisible: false, headerLeft: () => <GlassCloseButton /> };
}

function nativeHeaderItems() {
  return iosAtLeast(26);
}

export function cancelHeaderOptions(label: string, onPress: () => void) {
  return {
    headerBackVisible: false as const,
    headerLeft: () => <GlassCloseButton label={label} onPress={onPress} />,
    ...(nativeHeaderItems()
      ? {
          unstable_headerLeftItems: () => [
            {
              type: "button" as const,
              label,
              icon: { type: "sfSymbol" as const, name: "xmark" as const },
              variant: "plain" as const,
              onPress,
            },
          ],
        }
      : {}),
  };
}

export function trailingHeaderOptions(label: string, onPress: () => void, disabled = false) {
  return {
    headerRight: () => (
      <NativeActionButton
        disabled={disabled}
        fill={false}
        label={label}
        onPress={onPress}
        size="bar"
      />
    ),
    ...(nativeHeaderItems()
      ? {
          unstable_headerRightItems: () => [
            {
              type: "button" as const,
              // The verb (Save, Restore) as text: it says more than a checkmark would.
              label,
              variant: "done" as const,
              tintColor: native.label,
              disabled,
              onPress,
            },
          ],
        }
      : {}),
  };
}
