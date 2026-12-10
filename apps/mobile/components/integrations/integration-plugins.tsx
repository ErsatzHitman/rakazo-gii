import { useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@rakazo/contracts";
import { OTHER_PLUGINS, pluginSite } from "@rakazo/core";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import type { PluginParams } from "../../lib/integrations/plugin-marketplace";
import { pluginParams } from "../../lib/integrations/plugin-marketplace";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { CatalogGroup } from "./catalog-group";
import { RowChevron } from "./connected-apps";
import { createIntegrationsStyles, LOGO_SIZE } from "./integrations-styles";
import { PluginIcon } from "./plugin-icon";

const SECTION_SIZE = 4;
export const PLUGIN_PAGE_SIZE = 20;

/** The plugin catalog: sections by category, or the matches while searching or filtering. */
export function PluginSection({
  pluginsState,
  catalogReady,
  onRetry,
  filtering,
  pluginMatches,
  brandMatches,
  pluginCount,
  onShowMore,
  plugins,
  categories,
  categoryLabel,
  onViewCategory,
  installedSources,
  onOpenPlugin,
  renderAppTile,
}: {
  pluginsState: "loading" | "ready" | "partial";
  catalogReady: boolean;
  onRetry: () => void;
  filtering: boolean;
  pluginMatches: PluginMarketplaceEntry[];
  brandMatches: { item: ConnectionCatalogItem; entry: PluginMarketplaceEntry }[];
  pluginCount: number;
  onShowMore: () => void;
  plugins: PluginMarketplaceEntry[];
  categories: string[];
  categoryLabel: (name: string) => string;
  onViewCategory: (name: string) => void;
  installedSources: Set<string>;
  onOpenPlugin: (params: PluginParams) => void;
  /** A managed app standing in for a plugin, shown as the catalog shows it. */
  renderAppTile: (item: ConnectionCatalogItem) => ReactNode;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  if (pluginsState === "loading") {
    return catalogReady ? (
      <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
    ) : null;
  }
  const failed =
    pluginsState === "partial" ? (
      <View style={styles.errorRow}>
        <Text style={[styles.secondary, styles.grow]}>{t`Some plugins could not be loaded.`}</Text>
        <NativeActionButton
          label={t`Retry`}
          fill={false}
          onPress={onRetry}
          prominence="secondary"
          size="compact"
        />
      </View>
    ) : null;
  if (filtering) {
    return (
      <>
        {failed}
        <CatalogGroup testID="plugin-results">
          {brandMatches.map(({ item }) => renderAppTile(item))}
          {pluginMatches.slice(0, pluginCount).map((entry) => (
            <PluginRow
              key={entry.id}
              entry={entry}
              installed={installedSources.has(entry.installedSource)}
              onOpen={onOpenPlugin}
            />
          ))}
        </CatalogGroup>
        {pluginCount < pluginMatches.length ? (
          <View style={styles.centered}>
            <NativeActionButton label={t`Show more`} onPress={onShowMore} prominence="secondary" />
          </View>
        ) : null}
      </>
    );
  }
  const uncategorized = plugins.filter((entry) => !entry.category);
  const sections: Array<[string, PluginMarketplaceEntry[]]> = [
    ...categories.map((name): [string, PluginMarketplaceEntry[]] => [
      name,
      plugins.filter((entry) => entry.category === name),
    ]),
    ...(uncategorized.length
      ? [[OTHER_PLUGINS, uncategorized] as [string, PluginMarketplaceEntry[]]]
      : []),
  ].filter(([, entries]) => entries.length);
  return (
    <>
      {failed}
      {sections.map(([name, entries]) => (
        <CatalogGroup
          key={name}
          testID="plugin-section"
          header={
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={styles.sectionLabel}>
                {name === OTHER_PLUGINS ? t`More` : categoryLabel(name)}
              </Text>
              {entries.length > SECTION_SIZE ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={12}
                  onPress={() => onViewCategory(name)}
                  style={dimOnPress()}
                >
                  <Text style={styles.link}>{t`View all`}</Text>
                </Pressable>
              ) : null}
            </View>
          }
        >
          {entries.slice(0, SECTION_SIZE).map((entry) => (
            <PluginRow
              key={entry.id}
              entry={entry}
              installed={installedSources.has(entry.installedSource)}
              onOpen={onOpenPlugin}
            />
          ))}
        </CatalogGroup>
      ))}
    </>
  );
}

function PluginRow({
  entry,
  installed,
  onOpen,
}: {
  entry: PluginMarketplaceEntry;
  installed: boolean;
  onOpen: (params: PluginParams) => void;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entry.displayName}
      onPress={() => onOpen(pluginParams(entry))}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <PluginIcon
        logo={entry.logo}
        name={entry.displayName}
        site={pluginSite(entry)}
        size={LOGO_SIZE}
      />
      <View style={styles.grow}>
        <Text numberOfLines={1} style={styles.title}>
          {entry.displayName}
        </Text>
        {entry.description ? (
          <Text numberOfLines={1} style={styles.secondary}>
            {entry.description}
          </Text>
        ) : null}
      </View>
      {installed ? <Text style={styles.secondary}>{t`Added`}</Text> : <RowChevron />}
    </Pressable>
  );
}
