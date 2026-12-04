import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem } from "@rakazo/contracts";
import { WATCH_UNAVAILABLE } from "@rakazo/contracts";
import { errorCode } from "@rakazo/core";
import { Text } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { useThemedStyles } from "../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { SettingsGroup, SettingsSwitch } from "../settings/settings-group";
import { createIntegrationsStyles } from "./integrations-styles";

/** One switch that has the Chief of Staff watch a connected app for new items. */
export function AppWatch({ item }: { item: ConnectionCatalogItem }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createIntegrationsStyles);
  const catalogKey = rpcQuery("connections/catalog").queryKey;
  const save = useSave({
    save: (enabled: boolean, send) =>
      send("connections/watch", { connectorId: item.connectorId, provider: item.slug, enabled }),
    stale: [catalogKey],
    // The app can no longer be watched, so the catalog says so and the switch goes away.
    onFailed: (error) => {
      if (errorCode(error) === WATCH_UNAVAILABLE)
        return queryClient.invalidateQueries({ queryKey: catalogKey });
    },
  });
  return (
    <>
      <SettingsGroup>
        <SettingsSwitch
          label={t`Watch for new items`}
          accessibilityLabel={t`Watch ${ph({ name: item.name })} for new items`}
          value={item.watch?.enabled ?? false}
          disabled={save.pending}
          onChange={save.run}
        />
      </SettingsGroup>
      {save.error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {errorText(save.error, t`Could not update watching`)}
        </Text>
      ) : null}
    </>
  );
}
