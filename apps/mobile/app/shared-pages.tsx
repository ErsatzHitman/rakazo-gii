import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { RowTile } from "../components/ui/row-accessories";
import { EmptyState, Reveal, SkeletonList, useLoadedLate } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { shape } from "../lib/appearance/shape";
import { useSideInsets } from "../lib/layout/side-insets";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { PageLoadFailure } from "../lib/pages/page-load-failure";
import { usePageReviewSignals } from "../lib/pages/page-review-reads";
import { targetRpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../lib/query/settings-target";

export default function SharedPagesScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const centerPadding = {
    paddingLeft: 24 + sideInsets.paddingLeft,
    paddingRight: 24 + sideInsets.paddingRight,
  };
  const { t } = useLingui();
  const [cursor, setCursor] = useState<string>();
  const list = useScreenQuery(targetRpcQuery(ACCOUNT_SETTINGS, "pageReviews/list", { cursor }));
  usePageReviewSignals();
  useScreenHeader({ title: t`Pages shared with you` });
  const loadedLate = useLoadedLate(!list.isPending);
  const items = list.isError ? [] : (list.data?.items ?? []);
  const next = list.isError ? null : list.data?.nextCursor;

  if (list.isPending) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
      >
        <SkeletonList rows={4} leading />
      </ScrollView>
    );
  }
  if (list.error) {
    return (
      <View style={[styles.center, centerPadding]}>
        <PageLoadFailure
          error={list.error}
          fallback={errorText(list.error)}
          retrying={list.isFetching}
          onRetry={() => void list.refetch()}
        />
      </View>
    );
  }
  if (!items.length && !cursor) {
    return (
      <EmptyState
        symbol={{ ios: "doc.text", android: "document-text-outline" }}
        title={t`No pages shared with you`}
      />
    );
  }
  return (
    <Reveal when={loadedLate} style={styles.screen}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
      >
        {items.length ? (
          <SettingsGroup leadingWidth={shape.tile.width}>
            {items.map(({ id, title }) => (
              <SettingsRow
                key={id}
                prominent
                title={title}
                chevron="right"
                leading={<RowTile symbol={{ ios: "person.2", android: "people-outline" }} />}
                onPress={() => router.push({ pathname: "/page-review", params: { pageId: id } })}
              />
            ))}
          </SettingsGroup>
        ) : null}
        {cursor || next ? (
          <View style={styles.paging}>
            {cursor ? (
              <NativeActionButton
                label={t`Back to first page`}
                prominence="secondary"
                fill={false}
                onPress={() => setCursor(undefined)}
              />
            ) : null}
            {next ? (
              <NativeActionButton
                label={t`Show more`}
                prominence="secondary"
                fill={false}
                onPress={() => setCursor(next)}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 24 },
  paging: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10 },
});
