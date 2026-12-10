import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CapabilityInstall } from "@rakazo/contracts";
import { pluginSite } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PluginIcon } from "../../components/integrations/plugin-icon";
import { SkillSymbol } from "../../components/integrations/skill-symbol";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import {
  SettingsGroup,
  SettingsLabel,
  SettingsRow,
} from "../../components/settings/settings-group";
import { Chevron } from "../../components/ui/row-accessories";
import { ErrorState, LoadingState, SkeletonList } from "../../components/ui/screen-state";
import type { PluginParams } from "../../lib/integrations/plugin-marketplace";
import {
  gitImportParams,
  installedPluginParams,
  pluginParams,
  pluginSkillCount,
  skillPacks,
} from "../../lib/integrations/plugin-marketplace";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

const LOGO_SIZE = 32;

/** Your skills in this space, the skills plugins added, and skill packs to browse. */
export default function SkillsScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const skills = useScreenQuery(rpcQuery("agentSkills/list"));
  const catalog = useScreenQuery(rpcQuery("marketplace/catalog", { query: "" }));
  const capabilities = useScreenQuery(rpcQuery("capabilities/list"));
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [gitUrl, setGitUrl] = useState("");

  // Plugin skills are listed by their plugin, not one by one.
  const ownSkills = (skills.data ?? []).filter((skill) => skill.source !== "plugin");
  const entries = catalog.data?.entries ?? [];
  const installs = (capabilities.data ?? []).filter((row) => row.kind === "plugin");
  const browseFailed = catalog.isError || capabilities.isError;
  const partial = browseFailed || Boolean(catalog.data?.unavailableRegistries.length);
  const state =
    !(browseFailed || (catalog.data && capabilities.data)) ||
    (partial && (catalog.isFetching || capabilities.isFetching))
      ? "loading"
      : partial
        ? "partial"
        : "ready";

  useScreenHeader({
    action: {
      label: t`From GitHub`,
      prominence: "secondary",
      onPress: () => setImporting((open) => !open),
    },
  });

  const installed = new Set(installs.map((row) => row.source));
  const packs = skillPacks(entries, query);
  const skillSets = installs.filter((install) => pluginSkillCount(install) > 0);
  const openSkills = (params: PluginParams) =>
    router.push({ pathname: "/plugin", params: { ...params, skillsOnly: "1" } });
  function setParams(install: CapabilityInstall): PluginParams {
    return installedPluginParams(install, entries);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {importing ? (
          <View testID="plugin-git-import" style={styles.card}>
            <TextInput
              value={gitUrl}
              onChangeText={setGitUrl}
              accessibilityLabel={t`Plugin GitHub URL`}
              placeholder="https://github.com/owner/plugin"
              placeholderTextColor={native.tertiaryLabel}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              keyboardType="url"
              maxLength={2048}
              style={styles.input}
            />
            <NativeActionButton
              disabled={!gitUrl.trim()}
              label={t`Preview`}
              onPress={() => openSkills(gitImportParams(gitUrl))}
              prominence="secondary"
            />
          </View>
        ) : null}
        <View testID="your-skills" style={styles.list}>
          <SettingsLabel>{t`Your skills`}</SettingsLabel>
          {skills.data ? null : skills.isFetching ? (
            <SkeletonList rows={3} leading detail />
          ) : skills.error ? (
            <ErrorState
              message={t`Could not load your skills`}
              onRetry={() => void skills.refetch()}
              inline
              style={styles.sectionState}
            />
          ) : null}
          {ownSkills.map((skill) => (
            <Pressable
              key={skill.id}
              testID="own-skill"
              accessibilityRole="button"
              accessibilityLabel={skill.name}
              onPress={() => router.push({ pathname: "/skill", params: { id: skill.id } })}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.skillMark}>
                <SkillSymbol size={17} />
              </View>
              <View style={styles.grow}>
                <Text numberOfLines={1} style={styles.title}>
                  {skill.name}
                </Text>
                {skill.organization || skill.description ? (
                  <Text numberOfLines={1} style={styles.secondary}>
                    {skill.organization ? t`Organization` : skill.description}
                  </Text>
                ) : null}
              </View>
              <Chevron />
            </Pressable>
          ))}
          <SettingsGroup>
            <SettingsRow
              accessibilityRole="button"
              leading={
                <NativeSymbol ios="plus" android="add" size={18} color={native.secondaryLabel} />
              }
              onPress={() => router.push("/skill")}
              title={t`New skill`}
            />
          </SettingsGroup>
        </View>
        {skillSets.length ? (
          <View testID="plugin-skill-sets" style={styles.list}>
            <SettingsLabel>{t`Plugins`}</SettingsLabel>
            {skillSets.map((install) => {
              const params = setParams(install);
              const count = pluginSkillCount(install);
              return (
                <Pressable
                  key={install.id}
                  testID="plugin-skill-set"
                  accessibilityRole="button"
                  accessibilityLabel={params.name}
                  onPress={() => openSkills(params)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <PluginIcon
                    logo={params.logo}
                    name={params.name}
                    site={params.site}
                    size={LOGO_SIZE}
                  />
                  <View style={styles.grow}>
                    <Text numberOfLines={1} style={styles.title}>
                      {params.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.secondary}>
                      {install.organization
                        ? t`Organization`
                        : t`${plural(count, { one: "# skill", other: "# skills" })}`}
                    </Text>
                  </View>
                  <Chevron />
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <View style={styles.list}>
          <SettingsLabel>{t`Browse`}</SettingsLabel>
          <TextInput
            value={query}
            onChangeText={setQuery}
            accessibilityLabel={t`Search skills`}
            placeholder={t`Search skills`}
            placeholderTextColor={native.tertiaryLabel}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={styles.input}
          />
          {state === "partial" ? (
            <View style={styles.row}>
              <Text style={[styles.secondary, styles.grow]}>
                {t`Some plugins could not be loaded.`}
              </Text>
              <NativeActionButton
                fill={false}
                label={t`Retry`}
                onPress={() => {
                  void catalog.refetch();
                  void capabilities.refetch();
                }}
                prominence="secondary"
              />
            </View>
          ) : null}
          {state !== "loading" ? null : packs.length ? (
            // Reading again with packs already listed: placeholder rows would sit among them.
            <LoadingState inline style={styles.sectionState} />
          ) : (
            <SkeletonList rows={3} leading detail />
          )}
          <View testID="skill-packs" style={styles.list}>
            {packs.map((entry) => (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                accessibilityLabel={entry.displayName}
                onPress={() => openSkills(pluginParams(entry))}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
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
                {installed.has(entry.installedSource) ? (
                  <Text style={styles.secondary}>{t`Added`}</Text>
                ) : (
                  <Chevron />
                )}
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 28 },
    card: { gap: 10 },
    // A label and its cards, each skill a card of its own.
    list: { gap: 7 },
    // A state between a label and the rows under it takes less room than one alone on a screen.
    sectionState: { paddingVertical: 12 },
    input: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: native.fillPressed,
      color: native.label,
      paddingHorizontal: 14,
      fontSize: 15,
    },
    // The same card, inset and gap as the grouped rows beside it.
    row: {
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 16,
      borderCurve: "continuous",
      backgroundColor: native.groupedCell,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    pressed: { backgroundColor: native.fillPressed },
    skillMark: {
      width: LOGO_SIZE,
      height: LOGO_SIZE,
      borderRadius: 10,
      backgroundColor: native.fillPressed,
      alignItems: "center",
      justifyContent: "center",
    },
    grow: { flex: 1, gap: 2, minWidth: 0 },
    title: { color: native.label, fontSize: 15, fontWeight: "500" },
    secondary: { color: native.secondaryLabel, fontSize: 13 },
  });
}
