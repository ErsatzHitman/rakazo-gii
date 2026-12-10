import { useLingui } from "@lingui/react/macro";
import { MORNING_BRIEFING_UNAVAILABLE } from "@rakazo/contracts";
import { errorCode, localizedClock, ROUTINE_SCHEDULE_TIMES } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useFocusEffect, useIsFocused } from "expo-router";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { Text } from "react-native";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { useUiLocale } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { deviceTimeZone } from "../../lib/routines/routine";
import { SettingsGroup, SettingsSwitch } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { RowIcon } from "../ui/row-accessories";

/**
 * One switch, and its time of day while on, for the Chief of Staff's morning briefing. Any
 * `children` rows join the same card, and stand alone in it where there is no briefing.
 */
export function MorningBriefingGroup({ botId, children }: { botId: string; children?: ReactNode }) {
  const { t } = useLingui();
  const locale = useUiLocale();
  const tokens = useMobileTokens();
  const focused = useIsFocused();
  const read = rpcQuery("morningBriefing/get", { botId });
  const query = useScreenQuery(read, { enabled: Boolean(botId) });
  // Pausing or deleting the routine, here or on another device, reads as off.
  useSpaceChanges("routines", () => query.refetch({ cancelRefetch: false }), focused);
  const save = useSave({
    save: (input: { enabled: boolean; time?: string }, send) =>
      send("morningBriefing/set", { ...input, timeZone: deviceTimeZone() }),
    stale: [read.queryKey],
    // The viewer no longer owns the Chief: the read says so and the group goes.
    onFailed: (error) => {
      if (errorCode(error) === MORNING_BRIEFING_UNAVAILABLE)
        return queryClient.invalidateQueries({ queryKey: read.queryKey });
    },
  });
  const { reset } = save;
  useFocusEffect(useCallback(() => reset(), [reset]));

  const briefing = query.data;
  if (!briefing?.available) return children ? <SettingsGroup>{children}</SettingsGroup> : null;
  // The value being saved shows at once; a failed save falls back to what was read.
  const shown = save.pending && save.input ? save.input : null;
  const enabled = shown ? shown.enabled : briefing.enabled;
  const time = shown?.time ?? briefing.time;
  return (
    <>
      <SettingsGroup>
        <SettingsSwitch
          key="briefing"
          label={t`Morning briefing`}
          leading={<RowIcon ios="sun.max" android="sunny-outline" />}
          value={enabled}
          disabled={save.pending}
          onChange={(next) => save.run({ enabled: next })}
        />
        {enabled && time ? (
          <MenuPicker
            key="time"
            label={t`Time of day`}
            value={time}
            disabled={save.pending}
            choices={ROUTINE_SCHEDULE_TIMES.map((clock) => ({
              key: clock,
              label: localizedClock(clock, locale),
            }))}
            onChange={(next) => save.run({ enabled: true, time: next })}
          />
        ) : null}
        {children}
      </SettingsGroup>
      {save.error ? (
        <Text
          accessibilityRole="alert"
          style={{ ...typeScale.secondary, color: tokens.destructive, paddingHorizontal: 16 }}
        >
          {errorText(save.error, t`Could not update the morning briefing`)}
        </Text>
      ) : null}
    </>
  );
}
