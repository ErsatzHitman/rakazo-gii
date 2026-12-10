import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { NativeActionButton } from "../native/native-action-button";

/** A failed first load of a settings screen, with the way to try it again. */
export function LoadFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <View style={{ gap: 12, paddingHorizontal: 4 }}>
      <Text
        accessibilityRole="alert"
        style={{ ...typeScale.secondary, color: mobileTokens().destructive }}
      >
        {message}
      </Text>
      <NativeActionButton
        label={t`Retry`}
        fill={false}
        prominence="secondary"
        size="bar"
        onPress={onRetry}
      />
    </View>
  );
}
