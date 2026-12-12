import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { PageSummary } from "@rakazo/contracts";
import { PAGE_TITLE_MAX_LENGTH } from "@rakazo/contracts";
import { pageSharingLabel } from "@rakazo/i18n/page-review";
import { typeScale } from "@rakazo/ui-tokens";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTextEditDialog } from "../components/bots/profile-edit-dialog";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { LongPressMenu } from "../components/ui/long-press-menu";
import { RowTile } from "../components/ui/row-accessories";
import { EmptyState, Reveal, SkeletonList, useLoadedLate } from "../components/ui/screen-state";
import { rpc } from "../lib/api/api";
import { dimOnPress } from "../lib/appearance/press";
import { iconSize, shape } from "../lib/appearance/shape";
import { formatActivityRelativeTime } from "../lib/i18n/relative-time";
import { useSideInsets } from "../lib/layout/side-insets";
import { useMobileTokens, useResolvedAppearance } from "../lib/native/native";
import { PageLoadFailure } from "../lib/pages/page-load-failure";
import { getLatestPage, removePage, renamePage } from "../lib/pages/pages";
import { usePagedPages } from "../lib/pages/use-paged-pages";

/** The bot's pages, pinned first and then most recently updated. */
export default function PagesScreen() {
  const { botId, groupId } = useLocalSearchParams<{ botId?: string; groupId?: string }>();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const centerPadding = {
    paddingLeft: 24 + sideInsets.paddingLeft,
    paddingRight: 24 + sideInsets.paddingRight,
  };
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { listed, showMore, refresh } = usePagedPages({ botId, groupId });
  const [problem, setProblem] = useState<string | null>(null);
  const rename = useTextEditDialog(t`Rename`, PAGE_TITLE_MAX_LENGTH);
  const loadedLate = useLoadedLate(listed.status !== "loading");

  if (listed.status === "loading") {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
      >
        <SkeletonList rows={4} tile detail />
      </ScrollView>
    );
  }
  if (listed.status !== "ready") {
    return (
      <View style={[styles.center, centerPadding]}>
        <PageLoadFailure
          error={listed.error}
          fallback={t`Could not load pages.`}
          onRetry={refresh}
        />
      </View>
    );
  }
  if (listed.items.length === 0) {
    return (
      <EmptyState
        symbol={{ ios: "doc.text", android: "document-text-outline" }}
        title={
          groupId
            ? t`Pages this group builds for you appear here.`
            : t`Pages this bot builds for you appear here.`
        }
      />
    );
  }
  const open = (page: PageSummary) =>
    router.push({ pathname: "/page", params: { pageId: page.id } });
  // A failed change may still have been made with only its answer lost: the list is read again.
  const failed = (message: string) => () => {
    setProblem(message);
    refresh();
  };
  const act = (page: PageSummary, action: string) => {
    setProblem(null);
    if (action === "open") open(page);
    else if (action === "rename") {
      rename.ask(page.title, (title) => {
        if (!title || title === page.title) return;
        void renamePage(page.id, title).then(refresh, failed(t`Could not rename the page.`));
      });
    } else if (action === "share")
      router.push({ pathname: "/page-share", params: { pageId: page.id } });
    else if (action === "copy") {
      void getLatestPage(page.id, { refresh: true, link: true })
        .then(async (detail) => {
          // The menu was opened for a public link, so another sharing mode refreshes the list.
          if (detail.visibility === "link" && detail.shareUrl)
            await Clipboard.setStringAsync(detail.shareUrl);
          else refresh();
        })
        .catch(() => setProblem(t`Could not copy the link.`));
    } else if (action === "pin") {
      void rpc("pages/pin", { pageId: page.id, pinned: !page.pinned }).then(
        refresh,
        failed(t`Could not pin the page.`),
      );
    } else if (action === "delete") {
      Alert.alert(
        t`Delete ${ph({ name: page.title })}?`,
        t`Its link stops working. This cannot be undone.`,
        [
          { text: t`Cancel`, style: "cancel" },
          {
            text: t`Delete`,
            style: "destructive",
            onPress: () =>
              void removePage(page.id).then(refresh, failed(t`Could not delete the page.`)),
          },
        ],
      );
    }
  };
  const row = (page: PageSummary) => {
    const sharing = pageSharingLabel(page.visibility);
    const updated = formatActivityRelativeTime(page.updatedAt);
    return (
      <LongPressMenu
        key={page.id}
        marked
        colorScheme={colorScheme}
        title={page.title}
        separateLast
        actions={[
          { id: "open", image: "arrow.up.right.square", title: t`Open` },
          { id: "rename", image: "pencil", title: t`Rename` },
          { id: "share", image: "square.and.arrow.up", title: t`Share` },
          ...(page.visibility === "link"
            ? [{ id: "copy", image: "link" as const, title: t`Copy link` }]
            : []),
          {
            id: "pin",
            image: page.pinned ? "pin.slash" : "pin",
            title: page.pinned ? t`Unpin` : t`Pin`,
          },
          { id: "delete", image: "trash", title: t`Delete`, attributes: { destructive: true } },
        ]}
        onPressAction={(event) => act(page, event.nativeEvent.event)}
      >
        {(onLongPress) => (
          <SettingsRow
            accessibilityRole="button"
            // Android has no hint that a long press opens the menu, so the row offers it.
            chevron={onLongPress ? undefined : "right"}
            prominent
            title={page.title}
            detail={updated}
            value={sharing}
            leading={<RowTile symbol={{ ios: "doc.text", android: "document-text-outline" }} />}
            fixedTrailing
            trailing={
              onLongPress ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t`Page actions`}
                  onPress={onLongPress}
                  style={dimOnPress(styles.actions)}
                >
                  <NativeSymbol
                    ios="ellipsis"
                    android="ellipsis-horizontal"
                    size={iconSize.row}
                    color={tokens.mutedForeground}
                  />
                </Pressable>
              ) : undefined
            }
            onPress={() => open(page)}
            onLongPress={onLongPress}
          />
        )}
      </LongPressMenu>
    );
  };
  const pinned = listed.items.filter((page) => page.pinned);
  const rest = listed.items.filter((page) => !page.pinned);
  const displayedProblem = problem ?? (listed.paginationFailed ? t`Could not load pages.` : null);
  return (
    <Reveal when={loadedLate} style={styles.screen}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
      >
        {displayedProblem ? (
          <Text
            accessibilityRole="alert"
            style={[styles.problem, typeScale.secondary, { color: tokens.destructive }]}
          >
            {displayedProblem}
          </Text>
        ) : null}
        {pinned.length ? (
          <SettingsGroup label={t`Pinned`} leadingWidth={shape.tile.width}>
            {pinned.map(row)}
          </SettingsGroup>
        ) : null}
        {rest.length ? (
          <SettingsGroup leadingWidth={shape.tile.width}>{rest.map(row)}</SettingsGroup>
        ) : null}
        {rename.dialog}
        {listed.nextCursor ? (
          <NativeActionButton
            label={t`Show more`}
            prominence="secondary"
            fill={false}
            style={styles.more}
            onPress={() => void showMore()}
          />
        ) : null}
      </ScrollView>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 24 },
  problem: { paddingHorizontal: 16 },
  more: { alignSelf: "center" },
  actions: {
    width: shape.circle.width,
    height: shape.circle.height,
    alignItems: "center",
    justifyContent: "center",
  },
});
