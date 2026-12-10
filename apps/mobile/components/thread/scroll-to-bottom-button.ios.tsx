import { Button, Host } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  controlSize,
  frame,
  labelStyle,
  shapes,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { iosAtLeast, nativeTouchTarget } from "../../lib/native/native-controls";
import type { ScrollToBottomButtonProps } from "./scroll-to-bottom-button-fallback";
import { ScrollToBottomButtonFallback } from "./scroll-to-bottom-button-fallback";

export function ScrollToBottomButton(props: ScrollToBottomButtonProps) {
  const scheme = useResolvedAppearance();
  const tokens = useMobileTokens();
  if (!iosAtLeast(26)) return <ScrollToBottomButtonFallback {...props} />;
  return (
    <Host matchContents colorScheme={scheme} ignoreSafeArea="container">
      <Button
        label={props.accessibilityLabel}
        systemImage="chevron.down"
        onPress={props.onPress}
        modifiers={[
          buttonStyle("glass"),
          buttonBorderShape("circle"),
          controlSize("large"),
          labelStyle("iconOnly"),
          frame({ width: nativeTouchTarget, height: nativeTouchTarget }),
          contentShape(shapes.circle()),
          tint(tokens.foreground),
          accessibilityLabel(props.accessibilityLabel),
        ]}
      />
    </Host>
  );
}
