import { useLingui } from "@lingui/react/macro";
import type { ReactElement } from "react";
import { Alert } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { nativeVoiceStream } from "../../lib/calls/live/voice-stream";
import { accountRpcQuery, queryClient, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { SettingsSwitch } from "../settings/settings-group";
import { RowIcon } from "../ui/row-accessories";

/**
 * The row that lets the account use its own voice key for live calls, or null where it cannot
 * act: a user-funded connection on a build that has the audio module. It reads and saves by
 * itself; the caller places it in a `SettingsGroup`, which only draws a hairline for a row that
 * exists.
 */
export function useLiveCallSwitch(enabled: boolean): ReactElement | null {
  const { t } = useLingui();
  const statusRead = accountRpcQuery("voice/status", { scope: "account" });
  const live = useScreenQuery(statusRead, { enabled: enabled && nativeVoiceStream !== null }).data
    ?.live;
  const change = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (next: boolean, send) => {
      // The answer is the status as saved, so the switch keeps it if the read after it fails.
      queryClient.setQueryData(
        statusRead.queryKey,
        await send("voice/live/setOptIn", { scope: "account", enabled: next }),
      );
    },
    stale: [statusRead.queryKey],
    onFailed: (cause) =>
      Alert.alert(t`Live voice calls`, errorText(cause, t`Something went wrong. Try again.`)),
  });
  if (!enabled || !nativeVoiceStream || live?.funding !== "user") return null;
  return (
    <SettingsSwitch
      key="live-calls"
      label={t`Live voice calls`}
      leading={<RowIcon ios="phone" android="call-outline" />}
      value={change.pending ? change.input === true : live.optedIn}
      disabled={change.pending}
      onChange={(next) => change.run(next)}
    />
  );
}
