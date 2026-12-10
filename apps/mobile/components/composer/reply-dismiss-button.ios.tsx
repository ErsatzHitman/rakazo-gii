import { Button, Host, Image } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { t } from "@lingui/core/macro";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";

export function ReplyDismissButton({ onPress }: { onPress: () => void }) {
  const tokens = useMobileTokens();
  return (
    <Host matchContents colorScheme={useResolvedAppearance()} ignoreSafeArea="container">
      <Button
        onPress={onPress}
        modifiers={[buttonStyle("plain"), accessibilityLabel(t`Cancel reply`)]}
      >
        <Image
          systemName="xmark.circle.fill"
          size={20}
          color={tokens.mutedForeground}
          modifiers={[
            frame({ width: shape.circle.width, height: shape.circle.height }),
            contentShape(shapes.rectangle()),
          ]}
        />
      </Button>
    </Host>
  );
}
