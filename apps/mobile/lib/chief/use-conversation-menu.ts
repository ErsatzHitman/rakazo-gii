import type { MenuAction } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import { useNavigation } from "expo-router";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { currentApiBase, selectedSpaceId, subscribeSpaceSelection } from "../api/api";
import { selectSpace } from "../api/api-server";
import { displaySavedServer } from "../api/endpoint";
import { savedServers } from "../api/saved-servers";
import { serverMenuActions, serverMenuEntries, showsServerTitle } from "../api/server-menu";
import { useServerMenuAction } from "../api/use-server-menu-action";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";
import {
  activeOrganization,
  organizationSwitchActions,
  useOrganizations,
} from "../spaces/organizations";

const SPACE_PREFIX = "space:";

/**
 * Where the conversation is: the Space to talk in, and the organization or server when there are
 * several, as one native menu. Empty `actions` means there is nothing to switch between.
 */
export type ConversationMenu = {
  /** The selected Space, falling back to the organization or server while Spaces load. */
  title: string;
  /** The organization and server around the selected Space, when either can be switched. */
  detail: readonly string[];
  actions: readonly MenuAction[];
  onAction: (id: string) => void;
};

/**
 * The Space, organization and server switcher the navigation drawer shows. Its handler runs in the
 * conversation's screen, so a pick is refused once another screen is in front.
 */
export function useConversationMenu({
  enabled,
  allowAddServer,
}: {
  enabled: boolean;
  allowAddServer: boolean;
}): ConversationMenu {
  const { t } = useLingui();
  const navigation = useNavigation();
  const spaces = useScreenQuery(rpcQuery("spaces/list"), { enabled }).data?.spaces;
  const selected = useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId);
  const organizations = useOrganizations(enabled).data;
  const apiBase = currentApiBase();
  const servers = savedServers();
  const hasServerMenu = allowAddServer || showsServerTitle(apiBase, servers);
  const onServerAction = useServerMenuAction(apiBase, organizations);

  const organizationActions = organizationSwitchActions(organizations);
  const connection: MenuAction[] = hasServerMenu
    ? serverMenuActions(
        apiBase,
        serverMenuEntries(apiBase, servers),
        organizationActions,
        t`Add server…`,
      )
    : organizationActions.length > 0
      ? [{ id: "organizations", title: "", displayInline: true, subactions: organizationActions }]
      : [];
  const actions: MenuAction[] = [
    ...(spaces && spaces.length > 1
      ? [
          {
            id: "spaces",
            title: "",
            displayInline: true,
            subactions: spaces.map((space) => ({
              id: `${SPACE_PREFIX}${space.id}`,
              title: space.name,
              image: "square.stack" as const,
              state: space.id === selected ? ("on" as const) : ("off" as const),
            })),
          },
        ]
      : []),
    ...connection,
  ];

  // A new organization's default Space can share its name. Only the heading drops repeats.
  const [title = "", ...around] = new Set(
    [
      spaces?.find((space) => space.id === selected)?.name,
      organizationActions.length > 0 ? activeOrganization(organizations)?.name : undefined,
      hasServerMenu ? displaySavedServer(apiBase) : undefined,
    ].filter((part): part is string => Boolean(part)),
  );

  const handle = (id: string) => {
    if (!navigation.isFocused()) return;
    if (id.startsWith(SPACE_PREFIX)) {
      const spaceId = id.slice(SPACE_PREFIX.length);
      if (spaceId === selected) return;
      void selectSpace(spaceId).then((switched) => {
        if (!switched) Alert.alert(t`Could not switch spaces`, t`Try again.`);
      });
    } else onServerAction(id);
  };
  // The drawer keeps this one function, so a pick always runs the latest handler.
  const latest = useRef(handle);
  latest.current = handle;
  const onAction = useCallback((id: string) => latest.current(id), []);
  return { title, detail: around, actions, onAction };
}
