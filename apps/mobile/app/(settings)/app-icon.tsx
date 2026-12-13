import { useLingui } from "@lingui/react/macro";
import type { AppIcon } from "@rakazo/contracts";
import { APP_ICONS } from "@rakazo/contracts";
import { appIconLabel } from "@rakazo/i18n/app-icon";
import { Redirect } from "expo-router";
import { Image, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { Checkmark } from "../../components/ui/row-accessories";
import { ErrorState, LoadingState } from "../../components/ui/screen-state";
import { APP_ICON_IMAGES, appIconRead, setAppIcon } from "../../lib/appearance/app-icon";
import { shape } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { queryClient, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";

export default function AppIconSettings() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const styles = useThemedStyles(createSettingsPageStyles);
  const local = useThemedStyles(createStyles);
  const { data, isError, isFetching, refetch } = useScreenQuery(appIconRead);
  const change = useSave({
    save: async (icon: AppIcon) => {
      await setAppIcon(icon);
      queryClient.setQueryData(appIconRead.queryKey, { supported: true, icon });
    },
    stale: [appIconRead.queryKey],
  });
  if (isError || !data) {
    return (
      <SafeAreaView edges={["bottom"]} style={styles.screen}>
        {isError ? (
          <ErrorState message={t`Could not load the app icon`} onRetry={() => void refetch()} />
        ) : (
          <LoadingState />
        )}
      </SafeAreaView>
    );
  }
  if (!data.supported) return <Redirect href="/general" />;

  const shown = change.pending ? change.input : data.icon;
  const disabled = change.pending || isFetching;

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={[styles.content, local.content]}
        contentInsetAdjustmentBehavior="automatic"
      >
        <SettingsGroup accessibilityLabel={t`App icon`} leadingWidth={shape.tile.width}>
          {APP_ICONS.map((icon) => {
            const selected = icon === shown;
            const label = appIconLabel(icon);
            return (
              <SettingsRow
                key={icon}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (icon !== data.icon) change.run(icon);
                }}
                leading={<Image source={APP_ICON_IMAGES[icon]} style={local.icon} />}
                title={label}
                trailing={selected ? <Checkmark /> : null}
              />
            );
          })}
        </SettingsGroup>
        {change.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {t`Couldn't change the app icon`}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { gap: 8 },
    icon: { ...shape.tile, borderWidth: StyleSheet.hairlineWidth, borderColor: native.separator },
  });
}
