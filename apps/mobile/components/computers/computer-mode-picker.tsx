import { useLingui } from "@lingui/react/macro";
import type { ComputerMode } from "@rakazo/contracts";
import { BOT_COMPUTER_MODES } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSegmentedControl } from "../native/native-segmented-control";

export function ComputerModePicker({
  value,
  onChange,
  disabled = false,
  plain = false,
}: {
  value: ComputerMode | undefined;
  onChange: (mode: ComputerMode) => void;
  disabled?: boolean;
  plain?: boolean;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const picker = (
    <NativeSegmentedControl
      accessibilityLabel={t`Computer`}
      disabled={disabled}
      onChange={onChange}
      options={BOT_COMPUTER_MODES.map((value) => ({
        value,
        label: value === "team" ? t`Team` : t`Private`,
      }))}
      value={value}
    />
  );
  if (plain) return <View style={{ gap: 8 }}>{picker}</View>;
  // A labelled group on the page, like a settings section.
  return (
    <View style={{ marginTop: 24, gap: 7 }}>
      <Text
        accessibilityRole="header"
        style={{
          ...typeScale.label,
          color: tokens.mutedForeground,
          paddingStart: shape.row.paddingHorizontal,
        }}
      >
        {t`Computer`}
      </Text>
      <View style={{ ...shape.card, padding: 12, backgroundColor: tokens.card }}>{picker}</View>
    </View>
  );
}
