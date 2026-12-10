import { useLingui } from "@lingui/react/macro";
import { formatTimeSeparator } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useDateLocale } from "../../lib/i18n/i18n";

export function TimeSeparator({ createdAt }: { createdAt?: string }) {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  if (!createdAt) return null;
  return (
    <Text
      accessibilityRole="header"
      selectable={false}
      style={{
        color: mobileTokens().foreground,
        opacity: 0.64,
        ...typeScale.caption,
        fontVariant: ["tabular-nums"],
        textAlign: "center",
        marginVertical: 12,
      }}
    >
      {formatTimeSeparator(createdAt, dateLocale, {
        today: t`Today`,
        yesterday: t`Yesterday`,
      })}
    </Text>
  );
}
