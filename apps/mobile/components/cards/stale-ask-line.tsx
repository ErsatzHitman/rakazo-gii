import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/**
 * A question or approval nobody can answer any more: one quiet line instead of a card. The detail,
 * when there is one, opens under the line.
 */
export function StaleAskLine({
  title,
  detail,
  maxWidth,
  textProps,
}: {
  title: string;
  detail?: ReactNode;
  maxWidth: number;
  textProps?: object;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [open, setOpen] = useState(false);
  const line = (
    <>
      <View style={{ flexShrink: 1, gap: 2, maxWidth }}>
        <Text
          {...textProps}
          numberOfLines={open ? undefined : 2}
          style={{ color: tokens.mutedForeground, ...typeScale.secondary }}
        >
          {title}
        </Text>
        <Text style={{ color: tokens.mutedForeground, ...typeScale.caption }}>
          {t`No longer active`}
        </Text>
      </View>
      {detail ? (
        <View style={{ alignSelf: "center", marginStart: "auto" }}>
          <NativeSymbol
            ios={open ? "chevron.up" : "chevron.down"}
            android={open ? "chevron-up" : "chevron-down"}
            size={16}
            color={tokens.mutedForeground}
          />
        </View>
      ) : null}
    </>
  );
  const row = {
    alignSelf: "stretch",
    maxWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingVertical: 4,
  } as const;
  return (
    <View style={{ maxWidth }}>
      {detail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
          style={dimOnPress(row)}
        >
          {line}
        </Pressable>
      ) : (
        <View style={row}>{line}</View>
      )}
      {open ? detail : null}
    </View>
  );
}
