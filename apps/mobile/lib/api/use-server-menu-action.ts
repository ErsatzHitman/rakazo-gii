import { useLingui } from "@lingui/react/macro";
import type { OrganizationList } from "@rakazo/contracts";
import { useNavigation, useRouter } from "expo-router";
import { useRef } from "react";
import { Alert } from "react-native";
import { organizationSwitchEpoch } from "../spaces/organizations";
import { useOrganizationMenuAction } from "../spaces/use-organization-menu-action";
import { confirmUnsentSendLoss } from "../thread/send/unsent-send-warning";
import { currentApiBase } from "./api";
import { saveApiBase } from "./api-server";
import { probeApiBase } from "./endpoint";
import type { SavedServer } from "./saved-servers";
import { savedServers } from "./saved-servers";
import { ADD_SERVER, SERVER_ACTION_PREFIX, serverMenuTarget } from "./server-menu";
import { currentSessionGeneration } from "./session";

/**
 * What a pick from the server and organization menu does: opens the add-server form, switches
 * to another saved server once it answers, or switches organization.
 */
export function useServerMenuAction(current: string, organizations: OrganizationList | undefined) {
  const { t } = useLingui();
  const navigation = useNavigation();
  const router = useRouter();
  const onOrganization = useOrganizationMenuAction(organizations);
  const busy = useRef(false);

  async function switchTo(target: SavedServer) {
    const generation = currentSessionGeneration();
    const organizationEpoch = organizationSwitchEpoch();
    const stillCurrent = () =>
      navigation.isFocused() &&
      currentApiBase() === current &&
      currentSessionGeneration() === generation &&
      organizationSwitchEpoch() === organizationEpoch &&
      serverMenuTarget(target.apiBase, savedServers()) === target;
    busy.current = true;
    try {
      const probed = await probeApiBase(target.apiBase, fetch, target.headers);
      if (!stillCurrent()) return;
      if (!probed.ok) {
        Alert.alert(t`Could not switch servers`, probed.error);
        return;
      }
      if (!(await confirmUnsentSendLoss("server-switch")) || !stillCurrent()) return;
      const saved = await saveApiBase(probed.url, target.headers);
      if (!saved.ok && navigation.isFocused())
        Alert.alert(t`Could not switch servers`, saved.error);
    } finally {
      busy.current = false;
    }
  }

  return (action: string) => {
    if (busy.current || !navigation.isFocused() || currentApiBase() !== current) return;
    if (action === ADD_SERVER) {
      router.push({ pathname: "/server", params: { mode: "add" } });
    } else if (action.startsWith(SERVER_ACTION_PREFIX)) {
      const apiBase = action.slice(SERVER_ACTION_PREFIX.length);
      const target = serverMenuTarget(apiBase, savedServers());
      if (target && apiBase !== current) void switchTo(target);
    } else {
      onOrganization(action);
    }
  };
}
