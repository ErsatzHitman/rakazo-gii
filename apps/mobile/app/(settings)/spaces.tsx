import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeSymbol } from "../../components/native/native-symbol";
import { InitialAvatar } from "../../components/settings/initial-avatar";
import { CardRow, SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { RowIcon } from "../../components/ui/row-accessories";
import { ErrorState, Reveal, SkeletonList, useLoadedLate } from "../../components/ui/screen-state";
import { selectedSpaceId } from "../../lib/api/api";
import { errorText } from "../../lib/api/user-error";
import { iconSize } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useMobileTokens, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { openFromSettings } from "../../lib/settings/back-to-settings";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";
import { openFromSettingsSheet } from "../../lib/settings/settings-sheet";

/**
 * One Space shows its members under its name, and its own settings only when some were customized
 * while there were others; several each open their own settings, the one in use marked with a check.
 * A new Space is the header's plus.
 */
export default function SpacesSettings() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const currentSpaceId = selectedSpaceId();
  const query = useScreenQuery(rpcQuery("spaces/list"));
  const spaces = query.data?.spaces;
  const loadedLate = useLoadedLate(Boolean(spaces));
  const only = spaces?.length === 1 ? spaces[0] : undefined;
  const overrides = useScreenQuery(rpcQuery("spaceSettings/overrides", undefined, only?.id), {
    enabled: Boolean(only),
  });
  // A failed read keeps the row, whose screen shows the failure and a retry.
  const customized = (overrides.data?.length ?? 0) > 0 || overrides.isError;

  useScreenHeader({
    action: spaces
      ? {
          label: t`New private space`,
          icon: { ios: "plus", android: "add" },
          onPress: () => openFromSettingsSheet(router, "/new-space"),
        }
      : null,
  });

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
            <SkeletonList rows={2} />
          )
        ) : (
          <Reveal when={loadedLate} style={styles.list}>
            {only ? (
              <SettingsGroup label={only.name}>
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
                {customized ? (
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
              </SettingsGroup>
            ) : (
              spaces.map((space) => {
                const current = space.id === currentSpaceId;
                return (
                  <CardRow
                    key={space.id}
                    accessibilityRole="button"
                    accessibilityState={current ? { selected: true } : undefined}
                    chevron="right"
                    leading={<InitialAvatar name={space.name} />}
                    title={space.name}
                    trailing={
                      current ? (
                        <NativeSymbol
                          ios="checkmark"
                          android="checkmark"
                          size={iconSize.row}
                          color={tokens.foreground}
                        />
                      ) : undefined
                    }
                    onPress={() =>
                      router.push({
                        pathname: "/space",
                        params: { spaceId: space.id, name: space.name },
                      })
                    }
                  />
                );
              })
            )}
          </Reveal>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { width: "100%", ...settingsPageContent },
    list: { gap: 12 },
  });
}
