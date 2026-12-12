import type { MenuAction } from "@expo/ui/community/menu";
import {
  Box,
  Column,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuPopup,
  HorizontalDivider,
  Host,
  SelectableDropdownMenuItem,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  fillMaxSize,
  height,
  onSizeChanged,
  padding,
  Shapes,
  semantics,
  verticalScroll,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { typeScale } from "@rakazo/ui-tokens";
import { useFonts } from "expo-font";
import { Fragment, useImperativeHandle, useState } from "react";
import { I18nManager, StyleSheet, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fonts } from "../../lib/appearance/fonts";
import { shape } from "../../lib/appearance/shape";
import { tabletopLayout } from "../../lib/layout/fold-layout";
import { useFoldRegions } from "../../lib/layout/fold-regions";
import { useContentWidth } from "../../lib/layout/pane-layout";
import { useMobileTokens } from "../../lib/native/native";
import { actionIcon, MenuIcon, menuFont } from "./menu-icon.android";
import { MenuTrigger } from "./menu-trigger.android";
import type { MenuProps } from "./menu-view";

type ActionListProps = {
  actions: MenuAction[];
  onSelect: (id: string) => void;
  menuWidth: number;
  separateLast?: boolean;
};

// Keep the popup attached to the trigger in edge-to-edge windows, including above the IME.
const popup = { clippingEnabled: false };
const anchorGap = 6;

function ActionRow({
  action,
  menuWidth,
  onSelect,
}: Pick<ActionListProps, "menuWidth" | "onSelect"> & { action: MenuAction }) {
  const tokens = useMobileTokens();
  const [showSubmenu, setShowSubmenu] = useState(false);
  const enabled = !action.attributes?.disabled;
  const destructive = action.attributes?.destructive;
  const selected = action.state === "on";
  const color = !enabled
    ? tokens.mutedForeground
    : destructive
      ? tokens.destructive
      : selected
        ? tokens.link
        : tokens.popoverForeground;
  const iconColor = destructive || selected ? color : tokens.secondaryForeground;
  const select = () => onSelect(action.id ?? action.title);
  const choice =
    typeof action.image !== "string" ||
    action.image === "circle" ||
    (action.image === "checkmark.circle" && action.state !== undefined);
  // Material's selectable row measures text before trailing content. Reserve the full
  // icon columns and their gutters, even for an unbroken server address.
  const hasTrailing = (action.state !== undefined && !choice) || Boolean(action.subactions?.length);
  const text = (
    <Text
      style={{ ...typeScale.body, fontFamily: fonts.body, fontWeight: selected ? "600" : "400" }}
      modifiers={[width(Math.max(1, menuWidth - (hasTrailing ? 108 : 72)))]}
    >
      {action.title}
    </Text>
  );
  const icon = (
    <MenuIcon
      name={actionIcon(action.image, destructive)}
      color={enabled ? iconColor : tokens.mutedForeground}
    />
  );
  const modifiers = [width(menuWidth), semantics({ contentDescription: action.title })];
  if (action.state !== undefined) {
    return (
      <SelectableDropdownMenuItem
        selected={selected}
        enabled={enabled}
        onClick={select}
        colors={{
          containerColor: tokens.popover,
          selectedContainerColor: tokens.accent,
          disabledTextColor: tokens.mutedForeground,
          textColor: color,
          selectedTextColor: color,
        }}
        modifiers={modifiers}
      >
        <SelectableDropdownMenuItem.LeadingIcon>{icon}</SelectableDropdownMenuItem.LeadingIcon>
        <SelectableDropdownMenuItem.SelectedLeadingIcon>
          {!choice ? icon : <MenuIcon name="checkmark-circle" color={color} />}
        </SelectableDropdownMenuItem.SelectedLeadingIcon>
        <SelectableDropdownMenuItem.Text>{text}</SelectableDropdownMenuItem.Text>
        {selected && !choice ? (
          <SelectableDropdownMenuItem.TrailingContent>
            <MenuIcon name="checkmark" color={color} />
          </SelectableDropdownMenuItem.TrailingContent>
        ) : null}
      </SelectableDropdownMenuItem>
    );
  }
  const submenu = action.subactions?.length ? action.subactions : undefined;
  const row = (
    <DropdownMenuItem
      enabled={enabled}
      elementColors={{ textColor: color, disabledTextColor: tokens.mutedForeground }}
      modifiers={modifiers}
      onClick={submenu ? () => setShowSubmenu(true) : select}
    >
      <DropdownMenuItem.LeadingIcon>{icon}</DropdownMenuItem.LeadingIcon>
      <DropdownMenuItem.Text>{text}</DropdownMenuItem.Text>
      {submenu ? (
        <DropdownMenuItem.TrailingIcon>
          <MenuIcon
            name={I18nManager.isRTL ? "chevron-back" : "chevron-forward"}
            color={tokens.mutedForeground}
          />
        </DropdownMenuItem.TrailingIcon>
      ) : null}
    </DropdownMenuItem>
  );
  if (!submenu) return row;
  return (
    <Box>
      {row}
      <DropdownMenuPopup
        expanded={showSubmenu}
        anchorPosition="end"
        onDismissRequest={() => setShowSubmenu(false)}
        properties={popup}
        modifiers={[
          clip(Shapes.RoundedCorner(shape.card.borderRadius)),
          background(tokens.popover),
          padding(0, 8, 0, 8),
        ]}
      >
        <MenuBody
          actions={submenu}
          menuWidth={menuWidth}
          onSelect={(id) => {
            setShowSubmenu(false);
            onSelect(id);
          }}
        />
      </DropdownMenuPopup>
    </Box>
  );
}

// DropdownMenu applies its modifiers to the anchor. Bound the scrolling column inside
// the popup instead, leaving the native placement and transition on the trigger.
function MenuBody(props: ActionListProps) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => state.height);
  const fold = tabletopLayout(window.width, window.height, useFoldRegions());
  const visible = window.height - Math.max(insets.bottom, keyboard);
  const available = fold
    ? Math.min(fold.top - insets.top, visible - fold.top - fold.gap)
    : visible - insets.top;
  // Leave space for the rounded surface's vertical padding and Material's edge margins.
  const maxHeight = Math.max(48, Math.min(464, available - 112));
  const [measured, setMeasured] = useState<number>();
  const scroll = (measured ?? props.actions.length * 48) > maxHeight;
  return (
    <Column
      modifiers={[
        width(props.menuWidth),
        ...(scroll ? [height(maxHeight), verticalScroll()] : []),
        onSizeChanged((size) => setMeasured(size.height)),
      ]}
    >
      <ActionList {...props} />
    </Column>
  );
}

function ActionList({ actions, onSelect, menuWidth, separateLast }: ActionListProps) {
  const tokens = useMobileTokens();
  const visible = actions.filter((a) => !a.attributes?.hidden);
  return visible.map((action, index) => {
    const group = action.displayInline ? action.subactions : undefined;
    const previous = visible[index - 1];
    const divider =
      previous &&
      (group ||
        previous.displayInline ||
        (separateLast && index === visible.length - 1) ||
        (action.attributes?.destructive && !previous.attributes?.destructive));
    return (
      <Fragment key={action.id ?? action.title}>
        {divider ? (
          <HorizontalDivider
            color={tokens.border}
            thickness={StyleSheet.hairlineWidth}
            modifiers={[padding(16, 4, 16, 4)]}
          />
        ) : null}
        {group ? (
          <ActionList actions={group} onSelect={onSelect} menuWidth={menuWidth} />
        ) : (
          <ActionRow action={action} onSelect={onSelect} menuWidth={menuWidth} />
        )}
      </Fragment>
    );
  });
}

export function MenuView({
  children,
  actions,
  align = "end",
  separateLast,
  ref,
  shouldOpenOnLongPress,
  colorScheme,
  style,
  testID,
  onPressAction,
  onOpenMenu,
  onCloseMenu,
}: MenuProps) {
  const tokens = useMobileTokens();
  const [fontReady, fontError] = useFonts(menuFont);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const available = useContentWidth() ?? windowWidth;
  const hasChoices = actions.some(
    (action) =>
      action.state !== undefined || action.subactions?.some((item) => item.state !== undefined),
  );
  const menuWidth = Math.min(
    Math.max(available - 32, 1),
    hasChoices ? 280 : Math.round(224 * Math.max(1, fontScale)),
    280,
  );
  const [expanded, setExpanded] = useState<boolean | null>(null);
  function open() {
    setExpanded(true);
    onOpenMenu?.();
  }
  function dismiss() {
    setExpanded(false);
    onCloseMenu?.();
  }
  useImperativeHandle(ref, () => ({ show: open }));
  return (
    <View style={style} testID={testID}>
      {expanded !== null && (fontReady || fontError) ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Host
            colorScheme={colorScheme}
            seedColor={tokens.primary}
            ignoreSafeAreaKeyboardInsets
            style={{
              position: "absolute",
              top: -anchorGap,
              bottom: -anchorGap,
              width: menuWidth,
              [align]: 0,
            }}
          >
            <DropdownMenu
              expanded={expanded}
              onDismissRequest={dismiss}
              properties={popup}
              cornerRadius={shape.card.borderRadius}
              shadowElevation={12}
              color={tokens.popover}
              modifiers={[fillMaxSize()]}
            >
              <DropdownMenu.Items>
                <MenuBody
                  actions={actions}
                  separateLast={separateLast}
                  menuWidth={menuWidth}
                  onSelect={(id) => {
                    dismiss();
                    onPressAction?.({ nativeEvent: { event: id } });
                  }}
                />
              </DropdownMenu.Items>
            </DropdownMenu>
          </Host>
        </View>
      ) : null}
      <MenuTrigger shouldOpenOnLongPress={shouldOpenOnLongPress} open={open}>
        {children}
      </MenuTrigger>
    </View>
  );
}
