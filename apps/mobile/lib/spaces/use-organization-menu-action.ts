import { useLingui } from "@lingui/react/macro";
import type { OrganizationList } from "@rakazo/contracts";
import { Alert } from "react-native";
import { organizationForAction, switchOrganization } from "./organizations";

/** Switches to the organization row picked from a menu. */
export function useOrganizationMenuAction(list: OrganizationList | undefined) {
  const { t } = useLingui();
  return (action: string) => {
    const target = organizationForAction(list, action);
    if (!target || !list) return;
    void switchOrganization(target, list.organizations).then((switched) => {
      if (!switched) Alert.alert(t`Could not switch spaces`, t`Try again.`);
    });
  };
}
