import type { MenuAction, MenuComponentRef } from "@expo/ui/community/menu";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type {
  MessagingAgentConnection,
  MessagingChannelMembership,
  MessagingStatus,
} from "@rakazo/contracts";
import {
  createMessagingLinkGuard,
  messagingChatApps,
  messagingProviderName,
  messagingRequests,
} from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useFocusEffect, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { MenuView } from "../../components/menus/menu-view";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { RowTile } from "../../components/ui/row-accessories";
import { EmptyState, ErrorState, LoadingState } from "../../components/ui/screen-state";
import { selectedSpaceId, subscribeSpaceSelection } from "../../lib/api/api";
import { currentSessionGeneration, subscribeSessionGeneration } from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import {
  native,
  useMobileTokens,
  useResolvedAppearance,
  useThemedStyles,
} from "../../lib/native/native";
import type { SaveSend } from "../../lib/query/query";
import { formRead, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";

// One link code is issued at a time per session, across visits to this screen.
const linkScope = {};

export default function MessagingSettings() {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const session = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const linkGuard = useMemo(() => createMessagingLinkGuard(linkScope, session), [session]);
  const issuingLink = useSyncExternalStore(linkGuard.subscribe, linkGuard.isPending);
  // Re-rendered on a Space switch, so the reads below are for the Space now selected.
  useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId);
  // Requests are answered from what is on screen, so each visit reads everything afresh.
  const definitions = [
    formRead(rpcQuery("bots/list")),
    formRead(rpcQuery("messaging/status")),
    formRead(rpcQuery("messaging/installations/list")),
    formRead(rpcQuery("messaging/channels/list")),
    formRead(rpcQuery("messaging/connections/list")),
    formRead(rpcQuery("spaces/list")),
  ] as const;
  const reads = [
    useScreenQuery(definitions[0]),
    useScreenQuery(definitions[1]),
    useScreenQuery(definitions[2]),
    useScreenQuery(definitions[3]),
    useScreenQuery(definitions[4]),
    useScreenQuery(definitions[5]),
  ] as const;
  const [botsRead, statusRead, installationsRead, channelsRead, connectionsRead, spacesRead] =
    reads;
  // Shown together once every read this visit has answered, as one load.
  const loaded = reads.every((read) => read.isFetchedAfterMount && read.data);
  const bots = (loaded && botsRead.data) || [];
  const status = (loaded && statusRead.data) || null;
  const installations = (loaded && installationsRead.data) || {
    available: false,
    installations: [],
  };
  const channels = (loaded && channelsRead.data) || [];
  const connections = (loaded && connectionsRead.data) || [];
  const rooms = (loaded && spacesRead.data?.current.externalConversations) || [];
  const readFailure = reads.find((read) => read.error)?.error;
  const loadError = readFailure ? errorText(readFailure) : null;
  const reload = () => {
    for (const read of reads) void read.refetch();
  };
  const [link, setLink] = useState<{
    code: string;
    expiresAt: string;
    shared?: boolean;
    botId: string;
    provider: string;
    /** The row whose action issued the code, where it is shown. */
    row: string;
    knownIdentityBots: Record<string, string>;
  } | null>(null);
  const change = useSave({
    save: async (action: (send: SaveSend) => Promise<unknown>, send) => {
      await action(send);
    },
    stale: definitions.map((read) => read.queryKey),
  });
  const issue = useSave({
    save: async (
      input: {
        request: { isCurrent: () => boolean; finish: () => void };
        provider: string;
        row: string;
        botId: string;
        knownIdentityBots: Record<string, string>;
      },
      send,
    ) => {
      try {
        return await send("messaging/link/start", { botId: input.botId });
      } finally {
        input.request.finish();
      }
    },
    onSaved: (issued, { request, provider, row, botId, knownIdentityBots }) => {
      if (request.isCurrent()) setLink({ ...issued, botId, provider, row, knownIdentityBots });
    },
  });
  const busy = change.pending;
  // A code request that was superseded keeps its failure to itself.
  const issueError = issue.error && issue.input?.request.isCurrent() ? issue.error : null;
  const failed = change.error ?? issueError;
  const error = failed ? errorText(failed) : null;
  useFocusEffect(
    useCallback(
      () => () => {
        linkGuard.invalidate();
        setLink(null);
      },
      [linkGuard],
    ),
  );

  useEffect(() => {
    if (!link) return;
    if (
      status?.identities.some(
        (identity) =>
          identity.provider === link.provider &&
          identity.botId === link.botId &&
          link.knownIdentityBots[identity.id] !== identity.botId,
      )
    ) {
      setLink(null);
    }
  }, [link, status]);
  const untilLinkExpiry = useMemo(
    () => (link ? Math.max(0, Date.parse(link.expiresAt) - Date.now()) : null),
    [link],
  );
  useTimeout(() => setLink(null), untilLinkExpiry, link);

  function act(action: (send: SaveSend) => Promise<unknown>) {
    linkGuard.invalidate();
    issue.reset();
    setLink(null);
    change.run(action);
  }

  useEffect(
    () => () => {
      linkGuard.invalidate();
    },
    [linkGuard],
  );
  const botName = (id: string) => bots.find((bot) => bot.id === id)?.name;
  // A joined group names its agent only once a second chat app is linked: the
  // same group can then hold two of the caller's memberships, one per agent.
  const agentByIdentity = new Map(status?.identities.map((i) => [i.id, i.botName]) ?? []);
  const channelAgent = (channel: MessagingChannelMembership) =>
    agentByIdentity.size > 1 ? agentByIdentity.get(channel.identityId) : undefined;
  const { invites, connectionRequests } = messagingRequests({ status, channels, connections });
  const inviteTitle = (channel: MessagingChannelMembership, named: string | undefined) => {
    const agent = named ?? t`Your bot`;
    const group = channel.name;
    return group ? t`${agent} was invited to ${group}` : t`${agent} was invited to a group`;
  };
  const inviteDetail = (channel: MessagingChannelMembership) => {
    const app = messagingProviderName(channel.provider);
    return t`${app} group`;
  };
  const connectionRequestTitle = (
    connection: MessagingAgentConnection,
    named: string | undefined,
  ) => {
    const owner = connection.peerOwnerLabel;
    const peer = connection.peerBotName;
    return named
      ? t`${owner}'s ${peer} wants to connect to ${named}`
      : t`${owner}'s ${peer} wants to connect to your bot`;
  };
  const joinedChannels = channels.filter((channel) => channel.status === "approved");
  const otherConnections = connections.filter(
    (connection) =>
      connection.status === "approved" || (connection.status === "pending" && !connection.incoming),
  );
  const identities = status?.identities ?? [];
  const slackInstallations = installations.installations.filter(
    (installation) => installation.provider === "slack",
  );
  const { installable, installProviders, linkProviders, otherIdentities } = messagingChatApps({
    providers: status?.enabled ? status.providers : [],
    installAvailable: installations.available,
    installations: slackInstallations,
    identities,
  });
  const slackInstall = installable.includes("slack");
  const showSlack = installProviders.includes("slack");
  // A bot answers one chat app at a time.
  const linkedBots = new Set(identities.map((identity) => identity.botId));
  const identitiesOf = (provider: string) =>
    identities.filter((identity) => identity.provider === provider);
  // A teammate's workspace: DMs link to a bot of the member's own choosing.
  const memberLink =
    Boolean(installations.personalLinkAvailable) && Boolean(status?.providers.includes("slack"));

  function installSlack() {
    act(async (send) => {
      const { url } = await send("messaging/installations/start", {});
      await Linking.openURL(url);
    });
  }

  function startLink(row: string, provider: string, botId: string) {
    const request = linkGuard.begin();
    if (!request) return;
    change.reset();
    setLink(null);
    issue.run({
      request,
      provider,
      row,
      botId,
      knownIdentityBots: Object.fromEntries(
        identities.map((identity) => [identity.id, identity.botId]),
      ),
    });
  }

  const appTile = (
    <RowTile symbol={{ ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline" }} />
  );
  const textAction = (
    label: string,
    onPress: (send: SaveSend) => Promise<unknown>,
    prominence: "primary" | "secondary" = "secondary",
  ) => (
    <NativeActionButton
      label={label}
      prominence={prominence}
      size="compact"
      fill={false}
      style={styles.rowAction}
      disabled={busy || issuingLink}
      onPress={() => act(onPress)}
    />
  );
  const connectLabel = (provider: string) => {
    const app = messagingProviderName(provider);
    return t`Connect ${app}`;
  };
  const optionsLabel = (provider: string) => {
    const app = messagingProviderName(provider);
    return t`Options for ${app}`;
  };
  /**
   * Issues a code for `provider`. With a choice of bots it asks which first, showing the
   * ones already linked elsewhere as unavailable.
   */
  const linkAction = (row: string, provider: string, label: string, accessibilityLabel = label) => {
    const first = bots[0];
    const only = bots.length === 1 && first && !linkedBots.has(first.id) ? first : undefined;
    const disabled = busy || issuingLink;
    if (only || bots.length === 0) {
      return (
        <NativeActionButton
          label={label}
          accessibilityLabel={accessibilityLabel}
          prominence="secondary"
          size="compact"
          fill={false}
          style={styles.rowAction}
          disabled={disabled || !only}
          onPress={() => only && startLink(row, provider, only.id)}
        />
      );
    }
    return (
      <MessagingRowMenu
        label={accessibilityLabel}
        title={t`Bot`}
        actions={bots.map((bot) => ({
          id: bot.id,
          title: bot.name,
          image: "sparkles" as const,
          attributes: { disabled: linkedBots.has(bot.id) },
        }))}
        disabled={disabled}
        onAction={(botId) => startLink(row, provider, botId)}
      >
        <Text style={styles.link}>{label}</Text>
      </MessagingRowMenu>
    );
  };
  /** The code to send, right under the row that asked for it. */
  const linkCode = (row: string) => {
    if (!link || link.row !== row || Date.parse(link.expiresAt) <= Date.now()) return null;
    const address = status?.addresses?.[link.provider];
    return (
      <View key={`code:${row}`} style={styles.codeBlock}>
        <View style={styles.codeChip}>
          <Text selectable style={styles.codeValue}>
            {link.code}
          </Text>
        </View>
        <Text selectable style={styles.code}>
          {address
            ? t`Send ${ph({ code: link.code })} to ${ph({ address })} from ${ph({ app: messagingProviderName(link.provider) })} within 10 minutes.`
            : t`Send ${ph({ code: link.code })} from ${ph({ app: messagingProviderName(link.provider) })} within 10 minutes.`}
          {link.shared
            ? `\n${t`Everyone in this bot's space can read the chats it gets from ${ph({ app: messagingProviderName(link.provider) })}.`}`
            : ""}
        </Text>
      </View>
    );
  };
  /** A connected row's one control: a native menu of its actions, the removing one last. */
  const rowMenu = (
    provider: string,
    actions: MenuAction[],
    onAction: (id: string) => void,
    remove: { title: string; run: (send: SaveSend) => Promise<unknown> },
  ) => {
    const disabled = busy || issuingLink;
    return (
      <MessagingRowMenu
        label={optionsLabel(provider)}
        disabled={disabled}
        actions={[
          ...actions,
          {
            id: "remove-section",
            title: "",
            displayInline: true,
            subactions: [
              {
                id: "remove",
                image: "power",
                title: remove.title,
                attributes: { destructive: true },
              },
            ],
          },
        ]}
        onAction={(id) => {
          if (disabled) return;
          if (id === "remove") act(remove.run);
          else onAction(id);
        }}
      />
    );
  };
  /**
   * A linked account. `movable` offers a code for another bot: sent from this account, it
   * moves the same link, chats and all.
   */
  const identityRow = (identity: MessagingStatus["identities"][number], movable = false) => [
    <SettingsRow
      key={identity.id}
      leading={appTile}
      title={messagingProviderName(identity.provider)}
      detail={identity.address}
      value={identity.botName}
      fixedTrailing
      trailing={rowMenu(
        identity.provider,
        movable && bots.length > 1
          ? [
              {
                id: "change",
                image: "person",
                title: t`Change bot`,
                subactions: bots.map((bot) => ({
                  id: `bot:${bot.id}`,
                  title: bot.name,
                  image: "sparkles" as const,
                  attributes: { disabled: linkedBots.has(bot.id) },
                  state: bot.id === identity.botId ? ("on" as const) : undefined,
                })),
              },
            ]
          : [],
        (id) => startLink(`identity:${identity.id}`, identity.provider, id.slice("bot:".length)),
        {
          title: t`Unlink`,
          run: (send) => send("messaging/identities/unlink", { identityId: identity.id }),
        },
      )}
    />,
    linkCode(`identity:${identity.id}`),
  ];
  /** A request: its sentence, then the answers on their own line beneath it. */
  const requestRow = (
    key: string,
    title: string,
    detail: string | undefined,
    onRespond: (accept: boolean, send: SaveSend) => Promise<unknown>,
  ) => (
    <View key={key}>
      <SettingsRow title={title} detail={detail} />
      <View style={styles.actions}>
        {textAction(t`Allow`, (send) => onRespond(true, send), "primary")}
        {textAction(t`Decline`, (send) => onRespond(false, send))}
      </View>
    </View>
  );

  const failure = error ?? loadError;
  const shownError = error ?? (status ? loadError : null);
  const hasRows =
    slackInstall ||
    memberLink ||
    [
      invites,
      connectionRequests,
      identities,
      slackInstallations,
      linkProviders,
      joinedChannels,
      otherConnections,
      rooms,
    ].some((rows) => rows.length > 0);

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
    >
      {failure && !status ? (
        <ErrorState
          message={failure}
          onRetry={() => {
            change.reset();
            issue.reset();
            reload();
          }}
          inline
        />
      ) : shownError ? (
        <View style={styles.errorCard}>
          <Text accessibilityRole="alert" style={styles.error}>
            {shownError}
          </Text>
        </View>
      ) : !loaded ? (
        <LoadingState />
      ) : !hasRows ? (
        <EmptyState
          symbol={{ ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline" }}
          title={t`No messaging apps connected`}
        />
      ) : null}
      <SettingsGroup label={t`Requests`}>
        {invites.map(({ channel, agent }) =>
          requestRow(
            channel.id,
            inviteTitle(channel, agent),
            inviteDetail(channel),
            (accept, send) =>
              send("messaging/channels/respond", { membershipId: channel.id, accept }),
          ),
        )}
        {connectionRequests.map(({ connection, agent }) =>
          requestRow(
            connection.id,
            connectionRequestTitle(connection, agent),
            undefined,
            (accept, send) =>
              send("messaging/connections/respond", { connectionId: connection.id, accept }),
          ),
        )}
      </SettingsGroup>
      <SettingsGroup label={t`Apps`} leadingWidth={shape.tile.width}>
        {slackInstallations.map((installation) => [
          <SettingsRow
            key={installation.id}
            leading={appTile}
            title={messagingProviderName(installation.provider)}
            detail={installation.workspaceName}
            value={installation.botName ?? botName(installation.botId)}
            fixedTrailing
            trailing={rowMenu(
              installation.provider,
              status?.providers.includes(installation.provider)
                ? [{ id: "link-dms", image: "link" as const, title: t`Link DMs` }]
                : [],
              () =>
                startLink(`install:${installation.id}`, installation.provider, installation.botId),
              {
                title: t`Disconnect`,
                run: (send) => send("messaging/installations/remove", { id: installation.id }),
              },
            )}
          />,
          linkCode(`install:${installation.id}`),
        ])}
        {showSlack ? identitiesOf("slack").map((identity) => identityRow(identity)) : null}
        {slackInstall && slackInstallations.length === 0 ? (
          <SettingsRow
            key="slack"
            leading={appTile}
            title={messagingProviderName("slack")}
            trailing={
              <NativeActionButton
                label={t`Connect`}
                accessibilityLabel={connectLabel("slack")}
                prominence="secondary"
                size="compact"
                fill={false}
                style={styles.rowAction}
                disabled={busy || issuingLink}
                onPress={installSlack}
              />
            }
          />
        ) : null}
        {memberLink ? (
          <SettingsRow
            key="member"
            leading={appTile}
            title={messagingProviderName("slack")}
            trailing={linkAction("member", "slack", t`Link DMs`)}
          />
        ) : null}
        {memberLink ? linkCode("member") : null}
        {slackInstall && slackInstallations.length ? (
          <SettingsRow
            key="add-workspace"
            accessibilityRole="button"
            disabled={busy || issuingLink}
            leading={<RowTile symbol={{ ios: "plus", android: "add" }} />}
            onPress={installSlack}
            title={t`Add workspace`}
          />
        ) : null}
        {linkProviders.map((provider) => {
          const linked = identitiesOf(provider);
          if (linked.length) return linked.map((identity) => identityRow(identity, true));
          return [
            <SettingsRow
              key={provider}
              leading={appTile}
              title={messagingProviderName(provider)}
              trailing={linkAction(`app:${provider}`, provider, t`Connect`, connectLabel(provider))}
            />,
            linkCode(`app:${provider}`),
          ];
        })}
        {otherIdentities.map((identity) => identityRow(identity))}
      </SettingsGroup>
      <SettingsGroup label={t`Conversations`} leadingWidth={shape.tile.width}>
        {joinedChannels.map((channel) => (
          <SettingsRow
            key={channel.id}
            leading={<RowTile symbol={{ ios: "person.2", android: "people-outline" }} />}
            title={channel.name ?? t`Group`}
            detail={messagingProviderName(channel.provider)}
            value={channelAgent(channel)}
            trailing={textAction(t`Leave`, (send) =>
              send("messaging/channels/leave", { membershipId: channel.id }),
            )}
          />
        ))}
        {otherConnections.map((connection) => (
          <SettingsRow
            key={connection.id}
            leading={
              <RowTile
                symbol={{ ios: "arrow.left.arrow.right", android: "swap-horizontal-outline" }}
              />
            }
            title={`${connection.peerOwnerLabel}'s ${connection.peerBotName}`}
            value={connection.status === "pending" ? t`Pending` : undefined}
            trailing={
              connection.status === "approved"
                ? textAction(t`Revoke`, (send) =>
                    send("messaging/connections/revoke", { connectionId: connection.id }),
                  )
                : undefined
            }
          />
        ))}
        {rooms.map((room) => (
          <SettingsRow
            key={room.id}
            leading={<RowTile symbol={{ ios: "number", android: "chatbubble-outline" }} />}
            title={room.displayName || t`External conversation`}
            detail={messagingProviderName(room.provider)}
            chevron="right"
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/team-conversation",
                params: { conversationId: room.id },
              })
            }
          />
        ))}
      </SettingsGroup>
    </ScrollView>
  );
}
function MessagingRowMenu({
  label,
  title,
  actions,
  disabled,
  onAction,
  children,
}: {
  label: string;
  title?: string;
  actions: MenuAction[];
  disabled: boolean;
  onAction: (id: string) => void;
  children?: ReactNode;
}) {
  const menu = useRef<MenuComponentRef>(null);
  const colorScheme = useResolvedAppearance();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  return (
    <View pointerEvents={disabled ? "none" : "auto"} style={disabled && styles.disabled}>
      <MenuView
        ref={menu}
        colorScheme={colorScheme}
        actions={actions}
        title={title}
        onPressAction={({ nativeEvent }) => {
          if (!disabled) onAction(nativeEvent.event);
        }}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled }}
          // TalkBack's activation does not reach the menu host; open it directly.
          accessibilityActions={
            Platform.OS === "android" && !disabled ? [{ name: "activate" }] : undefined
          }
          onAccessibilityAction={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  if (!disabled && nativeEvent.actionName === "activate") menu.current?.show();
                }
              : undefined
          }
          style={children ? styles.menuText : styles.menuButton}
        >
          {children ?? (
            <View style={styles.menuCircle}>
              <NativeSymbol
                ios="ellipsis"
                android="ellipsis-horizontal"
                size={20}
                color={tokens.foreground}
              />
            </View>
          )}
        </View>
      </MenuView>
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: settingsPageContent,
    actions: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    codeBlock: { gap: 10, paddingTop: 12, paddingBottom: 16 },
    codeChip: {
      alignSelf: "flex-start",
      marginHorizontal: 16,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 14,
      borderCurve: "continuous",
      backgroundColor: mobileTokens().glassFill,
    },
    codeValue: { color: mobileTokens().foreground, ...typeScale.headline, letterSpacing: 1 },
    code: { color: native.secondaryLabel, ...typeScale.secondary, paddingHorizontal: 16 },
    link: {
      color: native.label,
      ...typeScale.label,
      fontWeight: "600",
      paddingHorizontal: 10,
      paddingVertical: 6,
      overflow: "hidden",
      backgroundColor: mobileTokens().secondary,
      ...shape.pill,
    },
    disabled: { opacity: 0.45 },
    rowAction: { alignSelf: "center" },
    menuButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      marginEnd: -4,
    },
    menuCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mobileTokens().secondary,
    },
    menuText: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end" },
    errorCard: {
      ...shape.card,
      backgroundColor: native.groupedCell,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    error: { color: mobileTokens().destructive, ...typeScale.secondary },
  });
}
