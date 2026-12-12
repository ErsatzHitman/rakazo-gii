import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import type { ComposerModel } from "../../lib/composer/composer-model";
import { useMobileTokens } from "../../lib/native/native";
import { ModelMarkIcon } from "../models/model-mark";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

/** The chat's model in the composer's tool row; tapping it opens the model sheet. */
export function ModelChip({ model }: { model: ComposerModel }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const name = model.label;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={t`Model: ${ph({ model: name })}`}
      accessibilityValue={model.thinking ? { text: model.thinking } : undefined}
      onPress={model.onPress}
      style={{
        minHeight: shape.circle.height,
        flexShrink: 1,
        justifyContent: "center",
        minWidth: 0,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 8,
        }}
      >
        <ModelMarkIcon mark={model.mark} size={16} color={tokens.foreground} />
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              ...typeScale.secondary,
              fontWeight: fontWeight.medium,
              color: tokens.foreground,
              flexShrink: 1,
            }}
          >
            {name}
          </Text>
          {model.thinking ? (
            <Text
              numberOfLines={1}
              style={{
                ...typeScale.footnote,
                color: tokens.mutedForeground,
                flexShrink: 1,
              }}
            >
              {model.thinking}
            </Text>
          ) : null}
        </View>
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={12}
          color={tokens.mutedForeground}
        />
      </View>
    </PressableScale>
  );
}
