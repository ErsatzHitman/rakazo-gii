import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { InitialAvatar } from "../../components/settings/initial-avatar";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { RowIcon } from "../../components/ui/row-accessories";
import { ErrorState, Reveal, SkeletonList, useLoadedLate } from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { openFromSettings } from "../../lib/settings/back-to-settings";
import { openFromSettingsSheet } from "../../lib/settings/settings-sheet";

/**
 * One Space shows its members under its name, and its own settings only when some were customized
 * while there were others; several each open their own settings.
 */
export default function SpacesSettings() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const query = useScreenQuery(rpcQuery("spaces/list"));
  const spaces = query.data?.spaces;
  const loadedLate = useLoadedLate(Boolean(spaces));
  const only = spaces?.length === 1 ? spaces[0] : undefined;
  const overrides = useScreenQuery(rpcQuery("spaceSettings/overrides", undefined, only?.id), {
    enabled: Boolean(only),
  });
  // A failed read keeps the row, whose screen shows the failure and a retry.
  const customized = (overrides.data?.length ?? 0) > 0 || overrides.isError;

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        {!spaces ? (
          query.error ? (
            <ErrorState
              message={errorText(query.error)}
              onRetry={() => void query.refetch()}
              inline
            />
          ) : (
            <SkeletonList rows={3} />
          )
        ) : (
          <Reveal when={loadedLate} style={styles.groups}>
            <SettingsGroup label={only?.name}>
              {only ? (
                <SettingsRow
                  key="members"
                  accessibilityRole="button"
                  chevron="right"
                  leading={<RowIcon ios="person.2" android="people-outline" />}
                  title={t`Members`}
                  onPress={() =>
                    openFromSettings(
                      router,
                      { pathname: "/space-members", params: { spaceId: only.id } },
                      "/spaces",
                    )
                  }
                />
              ) : null}
              {only && customized ? (
                <SettingsRow
                  key="space-settings"
                  accessibilityRole="button"
                  chevron="right"
                  leading={<RowIcon ios="slider.horizontal.3" android="options-outline" />}
                  title={t`Settings for this Space`}
                  onPress={() =>
                    router.push({
                      pathname: "/space",
                      params: { spaceId: only.id, name: only.name },
                    })
                  }
                />
              ) : null}
              {only
                ? null
                : spaces.map((space) => (
                    <SettingsRow
                      key={space.id}
                      accessibilityRole="button"
                      chevron="right"
                      leading={<InitialAvatar name={space.name} />}
                      title={space.name}
                      onPress={() =>
                        router.push({
                          pathname: "/space",
                          params: { spaceId: space.id, name: space.name },
                        })
                      }
                    />
                  ))}
            </SettingsGroup>
            <SettingsGroup
              footer={t`Spaces keep work apart. Bots, chats, memory and computers never cross between them.`}
            >
              <SettingsRow
                key="new-space"
                accessibilityRole="button"
                leading={<RowIcon ios="plus" android="add" />}
                title={t`New private space`}
                onPress={() => openFromSettingsSheet(router, "/new-space")}
              />
            </SettingsGroup>
          </Reveal>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: {
      width: "100%",
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 32,
      gap: 28,
    },
    groups: { gap: 28 },
  });
}
