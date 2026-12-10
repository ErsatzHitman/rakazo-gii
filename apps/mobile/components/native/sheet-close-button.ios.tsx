import { Button, Host, Image, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { useLingui } from "@lingui/react/macro";
import { View } from "react-native";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";

/** The compact close circle, with its 44pt tap target spilling evenly past both sides. */
const SHEET_CLOSE_SIZE = 36;
const TARGET = 44;

export function SheetCloseButton({ onPress }: { onPress: () => void }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <View style={{ width: SHEET_CLOSE_SIZE, height: TARGET }}>
      <Host
        colorScheme={useResolvedAppearance()}
        ignoreSafeArea="container"
        style={{
          width: TARGET,
          height: TARGET,
          transform: [{ translateX: -(TARGET - SHEET_CLOSE_SIZE) / 2 }],
        }}
      >
        <Button onPress={onPress} modifiers={[buttonStyle("plain"), accessibilityLabel(t`Close`)]}>
          <ZStack
            modifiers={[
              frame({ width: SHEET_CLOSE_SIZE, height: SHEET_CLOSE_SIZE }),
              background(tokens.secondary, shapes.circle()),
              frame({ width: TARGET, height: TARGET }),
            ]}
          >
            <Image
              systemName="xmark"
              modifiers={[
                font({ size: 15, weight: "semibold" }),
                foregroundStyle(tokens.foreground),
              ]}
            />
          </ZStack>
        </Button>
      </Host>
    </View>
  );
}
