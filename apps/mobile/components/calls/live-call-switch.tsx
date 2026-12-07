import { useLingui } from "@lingui/react/macro";
import { Alert, StyleSheet, Text, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { nativeVoiceStream } from "../../lib/calls/live/voice-stream";
import { native, useThemedStyles } from "../../lib/native/native";
import { accountRpcQuery, queryClient, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { createVoiceStyles } from "../../lib/voice/voice-settings-styles";
import { NativeSwitch } from "../native/native-switch";

/**
 * Lets the account use its own voice key for live calls. It reads and saves by itself, and shows
 * only where it can act: a user-funded connection on a build that has the audio module.
 */
export function LiveCallSwitch() {
  const { t } = useLingui();
  const styles = useThemedStyles(createVoiceStyles);
  const statusRead = accountRpcQuery("voice/status", { scope: "account" });
  const live = useScreenQuery(statusRead, { enabled: nativeVoiceStream !== null }).data?.live;
  const change = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (enabled: boolean, send) => {
      // The answer is the status as saved, so the switch keeps it if the read after it fails.
      queryClient.setQueryData(
        statusRead.queryKey,
        await send("voice/live/setOptIn", { scope: "account", enabled }),
      );
    },
    stale: [statusRead.queryKey],
    onFailed: (cause) =>
      Alert.alert(t`Live voice calls`, errorText(cause, t`Something went wrong. Try again.`)),
  });
  if (!nativeVoiceStream || live?.funding !== "user") return null;
  const label = t`Live voice calls`;
  return (
    <View
      style={[
        styles.groupRow,
        { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: native.separator },
      ]}
    >
      <View style={styles.rowCopy}>
        <Text style={styles.cardTitle}>{label}</Text>
      </View>
      <NativeSwitch
        accessibilityLabel={label}
        value={change.pending ? change.input === true : live.optedIn}
        disabled={change.pending}
        onValueChange={(enabled) => change.run(enabled)}
      />
    </View>
  );
}
