import { useLingui } from "@lingui/react/macro";
import { I18nManager, Text } from "react-native";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";
import { createIntegrationsStyles } from "./integrations-styles";

/**
 * Leaves a view the integrations screen opens in place (an app, the add form) for its list. The
 * header's own back still leaves the screen, so this one says where it goes in words.
 */
export function BackPill({ onPress }: { onPress: () => void }) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={t`Back`}
      onPress={onPress}
      style={styles.backPill}
    >
      <NativeSymbol
        android={I18nManager.isRTL ? "chevron-forward" : "chevron-back"}
        color={native.label}
        ios="chevron.backward"
        size={15}
        weight="semibold"
      />
      <Text style={styles.backLabel}>{t`Back`}</Text>
    </PressableScale>
  );
}
