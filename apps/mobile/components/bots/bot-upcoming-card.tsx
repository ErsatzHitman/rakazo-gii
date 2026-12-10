import { useLingui } from "@lingui/react/macro";
import { writeSaved } from "@rakazo/core/query";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { dimOnPress } from "../../lib/appearance/press";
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
  return (
    <View style={{ marginTop: 24 }}>
      <Text
        accessibilityRole="header"
        style={{
          color: tokens.mutedForeground,
          fontSize: 12,
          fontWeight: "500",
          marginBottom: 8,
        }}
      >
        {t`Coming up`}
      </Text>
      <View style={{ backgroundColor: native.fill, borderRadius: 12, padding: 16, gap: 12 }}>
        {shown.map((item) => (
          <View
            key={item.id}
            style={{ minHeight: 48, flexDirection: "row", gap: 12, alignItems: "center" }}
          >
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: tokens.foreground, fontSize: 14 }}>
                {item.name}
              </Text>
              <Text style={{ color: tokens.mutedForeground, fontSize: 12, marginTop: 4 }}>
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
              disabled={cancel.pending}
              onPress={() => cancel.run(item.id)}
              style={dimOnPress({
                minWidth: 48,
                minHeight: 48,
                justifyContent: "center",
                alignItems: "center",
              })}
            >
              <NativeSymbol ios="xmark" android="close" size={18} color={tokens.mutedForeground} />
            </Pressable>
          </View>
        ))}
        {!all && items.length > SHOWN ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAll(true)}
            style={dimOnPress({ minHeight: 48, alignItems: "center", justifyContent: "center" })}
          >
            <Text style={{ color: tokens.mutedForeground }}>{t`Show more`}</Text>
          </Pressable>
        ) : null}
      </View>
      {cancel.error ? (
        <Text style={{ color: tokens.destructive, marginTop: 16 }}>{t`Could not cancel`}</Text>
      ) : null}
    </View>
  );
}
