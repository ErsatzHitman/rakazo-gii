import type { NativeStackNavigationOptions } from "expo-router";
import { useNavigation } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import type { ComponentProps, ComponentType } from "react";
import { useLayoutEffect, useRef } from "react";
import { Platform } from "react-native";
import { glassFallbackStyle } from "../../components/native/glass-surface-style";
import { NativeActionButton } from "../../components/native/native-action-button";
import type { NativeSymbol } from "../../components/native/native-symbol";
import { mobileTokens } from "../appearance/appearance";
import { shape } from "../appearance/shape";
import { iosAtLeast } from "../native/native-controls";
import { headerMenuGroups } from "./header-menu";

/** A header action's glyph: an SF Symbol on iOS and the shared outline icon on Android. */
export type ScreenHeaderIcon = {
  ios: SFSymbol;
  android: ComponentProps<typeof NativeSymbol>["android"];
};

export type ScreenHeaderAction = {
  kind?: never;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** A save in flight: the button shows disabled until it ends. */
  busy?: boolean;
  /** Primary unless named, as a header Save is. */
  prominence?: "primary" | "secondary" | "destructive";
  /**
   * Draws the action as a circular glass icon button named by `label`, for a universal action
   * (add, share, edit). Left out, the label shows on a compact pill.
   */
  icon?: ScreenHeaderIcon;
};

export type ScreenHeaderMenuProps = {
  label: string;
  items: readonly {
    id: string;
    label: string;
    symbol: SFSymbol;
    disabled?: boolean;
    secondary?: boolean;
  }[];
  onSelect: (id: string) => void;
};

type ScreenHeaderMenu = ScreenHeaderMenuProps & {
  kind: "menu";
  symbol: SFSymbol;
  Fallback: ComponentType<ScreenHeaderMenuProps>;
};

/**
 * A screen's title and its one trailing header action. On iOS 26 the action is a native bar item;
 * elsewhere it is a circle when it has an icon and a compact pill (ink-filled when primary) when
 * it is a word. A menu uses native bar items on iOS 26 and its supplied trigger elsewhere. The header is set again only when it would look
 * different, and a press always runs the handler of the latest render.
 *
 * A `title` left out keeps the one the layout gave the route. An `action` left out leaves the
 * trailing side alone, and `null` clears it. A button this hook put there never outlives its
 * action: it is cleared when the action stops being given, too.
 */
export function useScreenHeader({
  title,
  action,
}: {
  title?: string;
  action?: ScreenHeaderAction | ScreenHeaderMenu | null;
}) {
  const navigation = useNavigation();
  const latest = useRef(action);
  const installed = useRef(false);
  useLayoutEffect(() => {
    latest.current = action;
  });

  const trailing = action === undefined ? "untouched" : action ? "shown" : "cleared";
  const label = action?.label ?? "";
  const menu = action?.kind === "menu" ? action : undefined;
  const button = action?.kind === "menu" ? undefined : action;
  const inactive = Boolean(button?.disabled || button?.busy);
  const prominence = button?.prominence ?? "primary";
  const iconLayout = button?.icon && JSON.stringify(button.icon);
  const menuLayout = menu && JSON.stringify([menu.symbol, menu.items]);
  const Fallback = menu?.Fallback;

  useLayoutEffect(() => {
    const clears = trailing === "cleared" || (trailing === "untouched" && installed.current);
    if (title === undefined && trailing === "untouched" && !clears) return;
    const options: NativeStackNavigationOptions = title === undefined ? {} : { title };
    const press = () => {
      const now = latest.current;
      if (now && now.kind !== "menu" && !now.disabled && !now.busy) now.onPress();
    };
    installed.current = trailing === "shown";
    // A screen usually rebuilds its icon on every render; `iconLayout` says when it changed.
    const current = latest.current;
    const icon =
      iconLayout !== undefined && current && current.kind !== "menu" ? current.icon : undefined;
    if (clears) {
      if (iosAtLeast(26)) options.unstable_headerRightItems = undefined;
      else options.headerRight = undefined;
    } else if (menuLayout !== undefined && Fallback) {
      const menu = latest.current;
      if (menu?.kind === "menu") {
        Object.assign(
          options,
          headerMenuOptions(menu, (id) => {
            const now = latest.current;
            if (now?.kind === "menu") now.onSelect(id);
          }),
        );
      }
    } else if (trailing === "shown" && iosAtLeast(26)) {
      options.unstable_headerRightItems = () => [
        {
          type: "button" as const,
          label,
          ...(icon
            ? { accessibilityLabel: label, icon: { type: "sfSymbol" as const, name: icon.ios } }
            : {}),
          ...(prominence === "destructive"
            ? { tintColor: mobileTokens().destructive }
            : prominence === "primary"
              ? { variant: "prominent" as const, tintColor: mobileTokens().primary }
              : {}),
          disabled: inactive,
          onPress: press,
        },
      ];
    } else if (trailing === "shown" && icon) {
      options.headerRight = () => (
        <NativeActionButton
          accessibilityLabel={label}
          disabled={inactive}
          fill={false}
          icon={icon}
          onPress={press}
          prominence={prominence === "destructive" ? "destructive" : "secondary"}
          size="bar"
          // Android draws the floating glass circle; older iOS keeps the system's bordered button.
          style={Platform.OS === "android" ? headerCircle() : undefined}
        />
      );
    } else if (trailing === "shown") {
      options.headerRight = () => (
        <NativeActionButton
          disabled={inactive}
          fill={false}
          label={label}
          onPress={press}
          prominence={prominence}
          size="bar"
        />
      );
    }
    navigation.setOptions(options);
  }, [navigation, title, trailing, label, inactive, prominence, iconLayout, menuLayout, Fallback]);
}

function headerCircle() {
  return {
    ...shape.circle,
    minHeight: shape.circle.height,
    paddingHorizontal: 0,
    paddingVertical: 0,
    ...glassFallbackStyle(mobileTokens()),
  };
}

function headerMenuOptions(
  { label, items, symbol, Fallback }: ScreenHeaderMenu,
  onSelect: ScreenHeaderMenuProps["onSelect"],
): NativeStackNavigationOptions {
  if (!iosAtLeast(26)) {
    return { headerRight: () => <Fallback label={label} items={items} onSelect={onSelect} /> };
  }
  const [main, secondary] = headerMenuGroups(items);
  const action = ({ id, label, symbol, disabled }: (typeof items)[number]) => ({
    type: "action" as const,
    icon: { type: "sfSymbol" as const, name: symbol },
    disabled,
    label,
    onPress: () => onSelect(id),
  });
  return {
    unstable_headerRightItems: () => [
      {
        type: "menu",
        label,
        accessibilityLabel: label,
        icon: { type: "sfSymbol", name: symbol },
        menu: {
          items: [
            ...main.map(action),
            ...(secondary
              ? [
                  {
                    type: "submenu" as const,
                    label: "",
                    inline: true,
                    items: secondary.map(action),
                  },
                ]
              : []),
          ],
        },
      },
    ],
  };
}

/**
 * The native header search bar while `shown`, reporting each change of its text. Hiding it
 * reports an empty search, so a bar that comes back empty never leaves an old filter applied.
 */
export function useHeaderSearch({
  placeholder,
  shown,
  onChange,
}: {
  placeholder: string;
  shown: boolean;
  onChange: (text: string) => void;
}) {
  const navigation = useNavigation();
  const latest = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  useLayoutEffect(() => {
    const change = (text: string) => latest.current(text);
    if (!shown) change("");
    navigation.setOptions({
      headerSearchBarOptions: shown
        ? {
            placeholder,
            hideWhenScrolling: false,
            autoCapitalize: "none",
            onChangeText: (event: { nativeEvent: { text: string } }) =>
              change(event.nativeEvent.text),
            onCancelButtonPress: () => change(""),
            onClose: () => change(""),
          }
        : undefined,
    });
  }, [navigation, placeholder, shown]);
}
