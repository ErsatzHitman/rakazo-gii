import type { ReactNode } from "react";
import { cloneElement, isValidElement } from "react";
import type { ViewProps } from "react-native";
import { Pressable, View } from "react-native";

export function MenuTrigger({
  children,
  open,
  shouldOpenOnLongPress,
}: {
  children: ReactNode;
  open: () => void;
  shouldOpenOnLongPress?: boolean;
}) {
  // A tap target needs its label and press handler on the same TalkBack node.
  // Rows with their own gestures and accessibility actions keep those controls.
  const child = isValidElement<ViewProps>(children) ? children : null;
  // Some settings rows have one non-accessible width-measuring View around them.
  const target =
    child?.type === View &&
    !child.props.accessibilityLabel &&
    isValidElement<ViewProps>(child.props.children)
      ? child.props.children
      : child;
  const props =
    !shouldOpenOnLongPress &&
    target?.props.accessibilityLabel &&
    !target.props.onAccessibilityAction
      ? target.props
      : undefined;
  return (
    <Pressable
      onPress={shouldOpenOnLongPress ? undefined : open}
      onLongPress={shouldOpenOnLongPress ? open : undefined}
      accessible={Boolean(props)}
      focusable={Boolean(props)}
      accessibilityRole={props?.accessibilityRole}
      accessibilityLabel={props?.accessibilityLabel}
      accessibilityHint={props?.accessibilityHint}
      accessibilityState={props?.accessibilityState}
      accessibilityValue={props?.accessibilityValue}
      disabled={
        props && (props.accessibilityState?.disabled || child?.props.accessibilityState?.disabled)
      }
      hitSlop={props?.hitSlop}
      testID={props?.testID}
      android_disableSound
    >
      {props && child
        ? cloneElement(child, {
            accessible: false,
            importantForAccessibility: "no-hide-descendants",
            testID: undefined,
          })
        : children}
    </Pressable>
  );
}
