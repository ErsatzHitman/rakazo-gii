import { MenuView } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import type { OrganizationList } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { resolveMobileAppearance } from "../../lib/appearance/appearance";
import {
  activeOrganization,
  organizationActions,
  organizationForAction,
} from "../../lib/spaces/organizations";
import { useOrganizationMenuAction } from "../../lib/spaces/use-organization-menu-action";

const NEW_ORGANIZATION = "new-organization";
const ORGANIZATION_SETTINGS = "organization-settings";

/**
 * Wraps the account's organization row: a menu that switches organization, starts a new one,
 * or opens the active one's settings.
 */
export function OrganizationRowMenu({
  list,
  onCreate,
  onSettings,
  children,
}: {
  list: OrganizationList;
  onCreate: () => void;
  onSettings: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const onSwitch = useOrganizationMenuAction(list);
  const active = activeOrganization(list);
  // Native menu hosts size to their contents, so measure outside the host.
  const [width, setWidth] = useState<number>();
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={rowMenuStyles.fullWidth}
    >
      <MenuView
        style={rowMenuStyles.fullWidth}
        actions={[
          {
            id: "organizations",
            title: "",
            displayInline: true,
            subactions: organizationActions(list),
          },
          { id: NEW_ORGANIZATION, title: t`New organization`, image: "plus" },
          { id: ORGANIZATION_SETTINGS, title: t`Organization settings`, image: "gearshape" },
        ]}
        colorScheme={resolveMobileAppearance()}
        onPressAction={({ nativeEvent }) => {
          const action = nativeEvent.event;
          if (action === NEW_ORGANIZATION) onCreate();
          else if (action === ORGANIZATION_SETTINGS) onSettings();
          else if (organizationForAction(list, action)?.id !== active?.id) onSwitch(action);
        }}
      >
        <View style={[rowMenuStyles.fullWidth, { width }]}>{children}</View>
      </MenuView>
    </View>
  );
}

const rowMenuStyles = StyleSheet.create({
  fullWidth: { alignSelf: "stretch" },
});
