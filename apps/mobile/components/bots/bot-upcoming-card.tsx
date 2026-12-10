import { useLingui } from "@lingui/react/macro";
import { writeSaved } from "@rakazo/core/query";
import { typeScale } from "@rakazo/ui-tokens";
import { useFocusEffect, useIsFocused } from "expo-router";
import { Fragment, useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useDateLocale } from "../../lib/i18n/i18n";
import { native, useMobileTokens } from "../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { NativeSymbol } from "../native/native-symbol";

const SHOWN = 5;

/** What the assistant has set to do for itself, until it runs; shown only while there is some. */
export function BotUpcomingCard({ botId }: { botId: string }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const dateLocale = useDateLocale();
  const focused = useIsFocused();
  const [all, setAll] = useState(false);
  const read = rpcQuery("upcoming/list", { botId });
  const query = useScreenQuery(read, { onForeground: false });
  // A task the assistant sets, or one that starts, shows without leaving the screen.
  useSpaceChanges("routines", () => query.refetch({ cancelRefetch: false }), focused);
  const cancel = useSave({
    save: async (id: string, send) => {
      await send("upcoming/cancel", { botId, id });
      await writeSaved(queryClient, read.queryKey, (rows) =>
        (rows ?? []).filter((row) => row.id !== id),
      );
    },
  });
  const { reset } = cancel;
  useFocusEffect(useCallback(() => reset(), [reset]));

  const items = query.data ?? [];
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, SHOWN);
  const separator = {
    height: StyleSheet.hairlineWidth * 2,
    backgroundColor: native.separator,
  };
  return (
    <View style={{ marginTop: 24, gap: 7 }}>
      <Text
        accessibilityRole="header"
        style={{
          ...typeScale.label,
          color: native.secondaryLabel,
          paddingStart: shape.row.paddingHorizontal,
        }}
      >
        {t`Coming up`}
      </Text>
      <View
        style={{
          ...shape.card,
          paddingHorizontal: shape.row.paddingHorizontal,
          backgroundColor: native.groupedCell,
        }}
      >
        {shown.map((item, index) => (
          <Fragment key={item.id}>
            {index > 0 ? <View style={separator} /> : null}
            <View
              style={{
                minHeight: shape.row.minHeight,
                paddingVertical: 12,
                flexDirection: "row",
                gap: 12,
                alignItems: "center",
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ ...typeScale.body, color: tokens.foreground }}>
                  {item.name}
                </Text>
                <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
                  {new Date(item.runAt).toLocaleString(dateLocale, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t`Cancel ${item.name}`}
                hitSlop={11}
                disabled={cancel.pending}
                onPress={() => cancel.run(item.id)}
                style={dimOnPress({
                  minWidth: 22,
                  minHeight: 22,
                  alignItems: "center",
                  justifyContent: "center",
                })}
              >
                <NativeSymbol
                  ios="xmark"
                  android="close"
                  size={16}
                  color={tokens.mutedForeground}
                />
              </Pressable>
            </View>
          </Fragment>
        ))}
        {!all && items.length > SHOWN ? (
          <>
            <View style={separator} />
            <Pressable
              accessibilityRole="button"
              onPress={() => setAll(true)}
              style={dimOnPress({ minHeight: 48, alignItems: "center", justifyContent: "center" })}
            >
              <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
                {t`Show more`}
              </Text>
            </Pressable>
          </>
        ) : null}
      </View>
      {cancel.error ? (
        <Text
          style={{
            ...typeScale.secondary,
            color: tokens.destructive,
            marginTop: 9,
            paddingHorizontal: shape.row.paddingHorizontal,
          }}
        >
          {t`Could not cancel`}
        </Text>
      ) : null}
    </View>
  );
}
