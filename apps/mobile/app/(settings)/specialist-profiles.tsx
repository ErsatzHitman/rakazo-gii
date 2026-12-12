import { useLingui } from "@lingui/react/macro";
import { useIsFocused, useRouter } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { RowTile } from "../../components/ui/row-accessories";
import { EmptyState, ErrorState, SkeletonList } from "../../components/ui/screen-state";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { shape } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";

/** The reusable specialists the Chief of Staff keeps in this space, opened one by one to edit. */
export default function SpecialistProfilesScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const focused = useIsFocused();
  const profiles = useScreenQuery(rpcQuery("specialistProfiles/list"));
  useSpaceChanges("specialists", () => profiles.refetch({ cancelRefetch: false }), focused);

  const active = profiles.data?.filter((profile) => !profile.retiredAt) ?? [];
  const retired = profiles.data?.filter((profile) => profile.retiredAt) ?? [];
  const row = (profile: { id: string; name: string; description: string }, isRetired = false) => (
    <SettingsRow
      key={profile.id}
      accessibilityRole="button"
      chevron="right"
      detail={profile.description}
      dimmed={isRetired}
      leading={<RowTile symbol={{ ios: "person.2", android: "people-outline" }} />}
      onPress={() => router.push({ pathname: "/specialist-profile", params: { id: profile.id } })}
      title={profile.name}
    />
  );

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        {profiles.error ? (
          <ErrorState
            message={errorText(profiles.error, t`Could not load specialists`)}
            onRetry={() => void profiles.refetch()}
            inline
          />
        ) : !profiles.data ? (
          <SkeletonList rows={3} tile detail />
        ) : null}
        {!profiles.error && profiles.data?.length === 0 ? (
          <EmptyState
            symbol={{ ios: "person.2", android: "people-outline" }}
            title={t`No specialists yet`}
          />
        ) : null}
        <SettingsGroup leadingWidth={shape.tile.width}>
          {active.map((profile) => row(profile))}
        </SettingsGroup>
        <SettingsGroup label={t`Retired`} leadingWidth={shape.tile.width}>
          {retired.map((profile) => row(profile, true))}
        </SettingsGroup>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { flexGrow: 1, ...settingsPageContent },
  });
}
