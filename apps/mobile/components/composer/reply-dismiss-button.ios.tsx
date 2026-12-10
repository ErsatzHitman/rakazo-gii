import { Button, Host } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  controlSize,
  frame,
  labelStyle,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { t } from "@lingui/core/macro";
import { useResolvedAppearance } from "../../lib/native/native";
import { nativeTouchTarget } from "../../lib/native/native-controls";

export function ReplyDismissButton({ onPress }: { onPress: () => void }) {
  return (
    <Host matchContents colorScheme={useResolvedAppearance()} ignoreSafeArea="container">
      <Button
        label={t`Cancel reply`}
        systemImage="xmark.circle.fill"
        onPress={onPress}
        modifiers={[
          buttonStyle("plain"),
          controlSize("regular"),
          frame({ width: nativeTouchTarget, height: nativeTouchTarget }),
          contentShape(shapes.rectangle()),
          labelStyle("iconOnly"),
          accessibilityLabel(t`Cancel reply`),
        ]}
      />
    </Host>
  );
}
