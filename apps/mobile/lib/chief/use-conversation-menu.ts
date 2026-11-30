import type { MenuAction } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { currentApiBase, selectedSpaceId, subscribeSpaceSelection } from "../api/api";
import { selectSpace } from "../api/api-server";
import { savedServers } from "../api/saved-servers";
import { serverMenuActions, serverMenuEntries, showsServerTitle } from "../api/server-menu";
import { useServerMenuAction } from "../api/use-server-menu-action";
import { useReferral } from "../billing/referral";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";
import { organizationSwitchActions, useOrganizations } from "../spaces/organizations";

const SPACE_PREFIX = "space:";

/**
 * The conversation header's menu: the Space to talk in, the organization or server when there are
 * several, and the places the old chat list opened from.
 */
export function useConversationMenu() {
  const { t } = useLingui();
  const router = useRouter();
  const canInvite = Boolean(useReferral());
  const spaces = useScreenQuery(rpcQuery("spaces/list")).data?.spaces;
  const selected = useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId);
  const organizations = useOrganizations().data;
  const apiBase = currentApiBase();
  const servers = savedServers();
  const hasServerMenu = showsServerTitle(apiBase, servers);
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
  const search: MenuAction = { id: "search", title: t`Search`, image: "magnifyingglass" };
  const integrations: MenuAction = {
    id: "integrations",
    title: t`Integrations`,
    image: "puzzlepiece.extension",
  };
  const invite: MenuAction = { id: "invite", title: t`Invite a friend`, image: "gift" };
  const account: MenuAction = { id: "account", title: t`Account`, image: "person.crop.circle" };
  const shortcuts = [search, integrations, ...(canInvite ? [invite] : []), account];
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
              state: space.id === selected ? ("on" as const) : ("off" as const),
            })),
          },
        ]
      : []),
    ...connection,
    { id: "shortcuts", title: "", displayInline: true, subactions: shortcuts },
  ];

  const handle = (id: string) => {
    if (id.startsWith(SPACE_PREFIX)) {
      const spaceId = id.slice(SPACE_PREFIX.length);
      if (spaceId === selected) return;
      void selectSpace(spaceId).then((switched) => {
        if (!switched) Alert.alert(t`Could not switch spaces`, t`Try again.`);
      });
    } else if (id === "search") router.push("/search");
    else if (id === "integrations") router.push("/integrations");
    else if (id === "invite") router.push("/invite");
    else if (id === "account") router.push("/account");
    else onServerAction(id);
  };
  // The header keeps this one function, so a press always runs the latest handler.
  const latest = useRef(handle);
  latest.current = handle;
  const onAction = useCallback((id: string) => latest.current(id), []);
  return { label: t`Account`, actions, onAction };
}
