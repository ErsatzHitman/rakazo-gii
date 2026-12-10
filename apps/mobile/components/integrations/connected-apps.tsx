import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CapabilityInstall, McpServer, McpServerConnection } from "@rakazo/contracts";
import { mcpServerConnection, mcpServerNeedsSignIn } from "@rakazo/contracts";
import { mcpServerStatusLabel } from "@rakazo/i18n/plugin-catalog";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import type { PluginParams } from "../../lib/integrations/plugin-marketplace";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import { Chevron } from "../ui/row-accessories";
import { CatalogGroup } from "./catalog-group";
import { ConnectorIcon } from "./connector-icon";
import { createIntegrationsStyles, LOGO_SIZE } from "./integrations-styles";
import { PluginIcon } from "./plugin-icon";

function InstalledPluginRow({
  params,
  summary,
  signIn,
  onOpenPlugin,
}: {
  params: PluginParams;
  summary: string;
  signIn: boolean;
  onOpenPlugin: (params: PluginParams) => void;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  return (
    <Pressable
      testID="installed-plugin"
      accessibilityRole="button"
      accessibilityLabel={params.name}
      onPress={() => onOpenPlugin(params)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <PluginIcon logo={params.logo} name={params.name} site={params.site} size={LOGO_SIZE} />
      <View style={styles.grow}>
        <Text numberOfLines={1} style={styles.title}>
          {params.name}
        </Text>
        <Text numberOfLines={1} style={styles.secondary}>
          {summary}
        </Text>
      </View>
      {signIn ? (
        <NativeActionButton
          fill={false}
          label={t`Sign in`}
          onPress={() => onOpenPlugin(params)}
          prominence="secondary"
          size="compact"
          style={styles.rowAction}
        />
      ) : (
        <RowChevron />
      )}
    </Pressable>
  );
}

/** The disclosure chevron, pulled out by its side bearing so it ends where trailing text does. */
export function RowChevron() {
  const styles = useThemedStyles(createIntegrationsStyles);
  return (
    <View style={styles.chevron}>
      <Chevron />
    </View>
  );
}

/** How a connection stands: a quiet label after a small symbol in the status colour. */
export function ConnectionStatus({ state }: { state: McpServerConnection }) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const tokens = mobileTokens();
  const warning = state === "needs_sign_in" || state === "needs_client";
  const color =
    state === "connected"
      ? tokens.success
      : warning
        ? tokens.warning
        : state === "not_working"
          ? tokens.destructive
          : native.secondaryLabel;
  const symbol =
    state === "connected"
      ? { ios: "checkmark", android: "checkmark" as const }
      : warning
        ? { ios: "exclamationmark.triangle", android: "warning-outline" as const }
        : state === "not_working"
          ? { ios: "exclamationmark.circle", android: "alert-circle-outline" as const }
          : null;
  return (
    <View style={styles.connectionStatus}>
      {symbol ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <NativeSymbol {...symbol} size={14} color={color} />
        </View>
      ) : null}
      <Text
        numberOfLines={1}
        style={[styles.secondary, state === "not_working" && { color: tokens.destructive }]}
      >
        {mcpServerStatusLabel(state)}
      </Text>
    </View>
  );
}

/** A saved MCP server, how its connection stands, and its sign-in when it needs one. */
export function SavedServerRow({
  server,
  pending,
  oauthServerId,
  onAuthorize,
}: {
  server: McpServer;
  pending: string | null;
  /** A server just added to sign in to, offered Connect before it has ever been signed in. */
  oauthServerId: string | null;
  onAuthorize: (serverId: string) => void;
}) {
  const router = useRouter();
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  const state = mcpServerConnection(server);
  return (
    // Connect sits beside the row's button, not inside it, so VoiceOver reaches both.
    <View testID="registered-mcp-server" style={styles.row}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/mcp-server", params: { id: server.id } })}
        style={dimOnPress(styles.rowLink)}
      >
        <ConnectorIcon name={server.name} size={LOGO_SIZE} />
        <View style={styles.grow}>
          <Text numberOfLines={1} style={styles.title}>
            {server.name}
          </Text>
          {server.organization ? (
            <Text numberOfLines={1} style={styles.secondary}>
              {t`Organization`}
            </Text>
          ) : null}
        </View>
        <ConnectionStatus state={state} />
        <RowChevron />
      </Pressable>
      {server.manageable !== false &&
      server.enabled &&
      state !== "connected" &&
      state !== "needs_client" &&
      (server.oauthStatus === "reconnect" || server.id === oauthServerId) ? (
        <NativeActionButton
          label={server.oauthStatus === "reconnect" ? t`Reconnect` : t`Connect`}
          fill={false}
          busy={pending === `oauth:${server.id}`}
          onPress={() => onAuthorize(server.id)}
          prominence="secondary"
          size="compact"
          style={styles.rowAction}
        />
      ) : null}
    </View>
  );
}

export function sourceKindLabel(source: Pick<CapabilityInstall, "kind">) {
  return source.kind === "api" ? "OpenAPI" : source.kind === "graphql" ? "GraphQL" : "MCP";
}

/** What this account already has: connected apps, plugins with a connector, saved servers, then custom sources. */
export function ConnectedApps({
  connectedCatalog,
  connectorPlugins,
  mcpServers,
  standaloneServers,
  sources,
  mcpError,
  pending,
  oauthServerId,
  pluginParamsFor,
  onOpenPlugin,
  onAuthorize,
  onRetry,
}: {
  /** Rows for the catalog apps already connected. */
  connectedCatalog: ReactNode[];
  connectorPlugins: CapabilityInstall[];
  mcpServers: McpServer[];
  /** Servers no plugin installed. */
  standaloneServers: McpServer[];
  sources: CapabilityInstall[];
  mcpError: string | null;
  pending: string | null;
  oauthServerId: string | null;
  pluginParamsFor: (install: CapabilityInstall) => PluginParams;
  onOpenPlugin: (params: PluginParams) => void;
  onAuthorize: (serverId: string) => void;
  onRetry: () => void;
}) {
  const router = useRouter();
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  const apps =
    connectedCatalog.length + connectorPlugins.length + standaloneServers.length + sources.length;
  if (!apps && !mcpError) return null;
  return (
    <View testID="connected-apps" style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionLabel}>
        {t`Connected`}
      </Text>
      {mcpError ? (
        <View style={styles.errorRow}>
          <Text style={[styles.error, styles.grow]}>{mcpError}</Text>
          <NativeActionButton
            label={t`Retry`}
            fill={false}
            onPress={onRetry}
            prominence="secondary"
            size="compact"
          />
        </View>
      ) : null}
      <CatalogGroup>
        {connectedCatalog}
        {connectorPlugins.map((install) => {
          const servers = mcpServers.filter((server) => server.installId === install.id);
          return (
            <InstalledPluginRow
              key={install.id}
              params={pluginParamsFor(install)}
              summary={
                install.organization
                  ? t`Organization`
                  : servers.length === 1
                    ? t`1 connector`
                    : t`${ph({ count: servers.length })} connectors`
              }
              signIn={install.manageable !== false && servers.some(mcpServerNeedsSignIn)}
              onOpenPlugin={onOpenPlugin}
            />
          );
        })}
        {standaloneServers.map((server) => (
          <SavedServerRow
            key={server.id}
            server={server}
            pending={pending}
            oauthServerId={oauthServerId}
            onAuthorize={onAuthorize}
          />
        ))}
        {sources.map((source) => (
          <Pressable
            key={source.id}
            testID="tool-source"
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/tool-source", params: { id: source.id } })}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <ConnectorIcon name={source.name} size={LOGO_SIZE} />
            <View style={styles.grow}>
              <Text numberOfLines={1} style={styles.title}>
                {source.name}
              </Text>
              <Text numberOfLines={1} style={styles.secondary}>
                {sourceKindLabel(source)}
              </Text>
            </View>
            <RowChevron />
          </Pressable>
        ))}
      </CatalogGroup>
    </View>
  );
}
