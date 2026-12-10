import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { artifactPreviewKind } from "@rakazo/contracts";
import { artifactTypeLabel } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent, ScrollViewInstance } from "react-native";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { InkRefreshControl } from "../components/ui/ink-refresh-control";
import { PressableScale } from "../components/ui/pressable-scale";
import type { RowSymbol } from "../components/ui/row-accessories";
import { Chevron, RowTile } from "../components/ui/row-accessories";
import { EmptyState, ErrorState, LoadingState, Reveal } from "../components/ui/screen-state";
import type { MobileBot } from "../lib/api/mobile-types";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { shape } from "../lib/appearance/shape";
import { isMediaArtifact, mediaArtifactGallery } from "../lib/artifacts/artifact-gallery";
import type { MobileArtifactSummary } from "../lib/artifacts/artifacts";
import {
  listSpaceArtifacts,
  matchesArtifactQuery,
  removeArtifact,
} from "../lib/artifacts/artifacts";
import { formatActivityRelativeTime } from "../lib/i18n/relative-time";
import { useContentBottomInset } from "../lib/layout/content-bottom-inset";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { useBackToSettings } from "../lib/settings/back-to-settings";

const PAGE_SIZE = 30;

export default function ArtifactsScreen() {
  useBackToSettings();
  const sideInsets = useSideInsets();
  const navigation = useNavigation();
  const router = useRouter();
  const focused = useIsFocused();
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const contentBottomInset = useContentBottomInset();

  const bots = useScreenQuery(rpcQuery("bots/list")).data;
  const { botId } = useLocalSearchParams<{ botId?: string }>();
  const [activeBotId, setActiveBotId] = useState<string | null>(botId || null);
  const [madeByBots, setMadeByBots] = useState(false);
  const chipsScrollRef = useRef<ScrollViewInstance>(null);
  const initialChipLayout = useRef({
    viewportWidth: 0,
    contentWidth: 0,
    chip: null as { x: number; width: number } | null,
    revealed: false,
  });

  function revealInitialChip() {
    const layout = initialChipLayout.current;
    if (layout.revealed || !layout.viewportWidth || !layout.chip) return;
    const right = layout.chip.x + layout.chip.width;
    if (layout.contentWidth < right) return;
    chipsScrollRef.current?.scrollTo({
      x: Math.max(0, right - layout.viewportWidth),
      animated: false,
    });
    layout.revealed = true;
  }

  const [items, setItems] = useState<MobileArtifactSummary[] | null>(null);
  const [next, setNext] = useState<{
    cursor: string;
    botId: string | null;
    madeByBots: boolean;
  } | null>(null);
  const nextCursor =
    next?.botId === activeBotId && next.madeByBots === madeByBots ? next.cursor : null;
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchPageFailed, setSearchPageFailed] = useState(false);
  const loadingMoreRef = useRef(false);
  const pullingRef = useRef(false);
  const loadedPagesRef = useRef(1);
  const generationRef = useRef(0);
  const loadingPageRef = useRef(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const autoFetchedCursorRef = useRef<string | null>(null);
  const activeBotIdRef = useRef(activeBotId);
  const madeByBotsRef = useRef(madeByBots);
  const didFocusRef = useRef(false);
  activeBotIdRef.current = activeBotId;
  madeByBotsRef.current = madeByBots;

  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: t`Search artifacts…`,
        hideWhenScrolling: false,
        autoCapitalize: "none",
        onChangeText: (event: { nativeEvent: { text: string } }) =>
          setQuery(event.nativeEvent.text),
        onCancelButtonPress: () => setQuery(""),
        onClose: () => setQuery(""),
      },
    });
  }, [navigation, t]);

  const load = useCallback(
    async (botId: string | null, madeByBots: boolean, mode: "replace" | "refresh" | "live") => {
      // A read that starts during a pull-to-refresh supersedes it, so it reports its failure.
      const forPull = pullingRef.current;
      const pageCount = mode === "live" ? loadedPagesRef.current : 1;
      const generation = ++generationRef.current;
      loadingPageRef.current = true;
      setLoadingPage(true);
      loadingMoreRef.current = false;
      setLoadingMore(false);
      autoFetchedCursorRef.current = null;
      setSearchPageFailed(false);
      setLoadError(null);
      if (mode === "replace") {
        setRefreshError(null);
        loadedPagesRef.current = 1;
        setItems(null);
        setNext(null);
      }
      try {
        const input = {
          botId: botId ?? undefined,
          madeByBots,
          limit: PAGE_SIZE,
        };
        let page = await listSpaceArtifacts(input);
        const nextItems = [...page.items];
        let loaded = 1;
        while (loaded < pageCount && page.nextCursor && generation === generationRef.current) {
          page = await listSpaceArtifacts({ ...input, cursor: page.nextCursor });
          nextItems.push(...page.items);
          loaded++;
        }
        if (generation !== generationRef.current) return;
        loadedPagesRef.current = loaded;
        setItems(nextItems);
        setNext(page.nextCursor ? { cursor: page.nextCursor, botId, madeByBots } : null);
        setRefreshError(null);
      } catch (error) {
        if (generation !== generationRef.current) return;
        const message = errorText(error, t`Could not load artifacts.`);
        setLoadError(message);
        if (forPull) setRefreshError(message);
      } finally {
        if (generation === generationRef.current) {
          loadingPageRef.current = false;
          setLoadingPage(false);
        }
      }
    },
    [t],
  );

  useFocusEffect(
    useCallback(() => {
      if (!didFocusRef.current) {
        didFocusRef.current = true;
        return;
      }
      void load(activeBotIdRef.current, madeByBotsRef.current, "refresh");
    }, [load]),
  );
  useSpaceChanges(
    "artifacts",
    () => load(activeBotIdRef.current, madeByBotsRef.current, "live"),
    focused,
  );

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMoreRef.current || loadingPageRef.current) return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await listSpaceArtifacts({
        botId: activeBotId ?? undefined,
        madeByBots,
        cursor: nextCursor,
        limit: PAGE_SIZE,
      });
      if (generation !== generationRef.current) return;
      loadedPagesRef.current++;
      setItems((current) => (current ?? []).concat(page.items));
      setNext(page.nextCursor ? { cursor: page.nextCursor, botId: activeBotId, madeByBots } : null);
      setSearchPageFailed(false);
    } catch {
      if (generation === generationRef.current) setSearchPageFailed(true);
    } finally {
      if (generation === generationRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [activeBotId, madeByBots, nextCursor]);

  async function refresh() {
    if (pullingRef.current) return;
    setRefreshing(true);
    pullingRef.current = true;
    try {
      await load(activeBotId, madeByBots, "refresh");
    } finally {
      pullingRef.current = false;
      setRefreshing(false);
    }
  }

  function confirmDelete(item: MobileArtifactSummary) {
    Alert.alert(
      t`Delete "${ph({ name: item.name })}"?`,
      item.versionCount > 1
        ? t`This deletes all ${ph({ count: item.versionCount })} versions of this artifact. This can't be undone.`
        : t`This can't be undone.`,
      [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Delete`,
          style: "destructive",
          onPress: () =>
            void removeArtifact(item.id)
              .then(() => {
                setItems((current) => current?.filter((row) => row.id !== item.id) ?? current);
                void load(activeBotIdRef.current, madeByBotsRef.current, "refresh");
              })
              .catch((error: unknown) =>
                Alert.alert(t`Could not delete this artifact`, errorText(error, t`Try again.`)),
              ),
        },
      ],
    );
  }

  const queryActive = query.trim().length > 0;
  const filtered = useMemo(() => {
    if (!items) return null;
    if (!queryActive) return items;
    return items.filter((item) => matchesArtifactQuery(item, query));
  }, [items, query, queryActive]);
  const mediaGallery = useMemo(() => mediaArtifactGallery(filtered ?? []), [filtered]);
  const mediaGalleryParam = useMemo(
    () => (mediaGallery.length > 1 ? JSON.stringify(mediaGallery) : undefined),
    [mediaGallery],
  );
  const botsById = useMemo(() => new Map((bots ?? []).map((bot) => [bot.id, bot])), [bots]);

  useEffect(() => {
    autoFetchedCursorRef.current = null;
    setSearchPageFailed(false);
  }, [query, activeBotId, madeByBots]);

  useEffect(() => {
    if (
      loadingPage ||
      searchPageFailed ||
      !queryActive ||
      !nextCursor ||
      loadingMore ||
      items === null
    )
      return;
    if (filtered && filtered.length > 0) return;
    if (autoFetchedCursorRef.current === nextCursor) return;
    autoFetchedCursorRef.current = nextCursor;
    void loadMore();
  }, [
    filtered,
    items,
    loadMore,
    loadingMore,
    loadingPage,
    nextCursor,
    queryActive,
    searchPageFailed,
  ]);

  useEffect(() => {
    void load(activeBotId, madeByBots, "replace");
  }, [activeBotId, madeByBots, load]);

  return (
    <View style={[styles.screen, { paddingBottom: contentBottomInset }]}>
      <FlatList<MobileArtifactSummary>
        ListHeaderComponent={
          <View>
            <ScrollView
              ref={chipsScrollRef}
              onLayout={(event) => {
                initialChipLayout.current.viewportWidth = event.nativeEvent.layout.width;
                revealInitialChip();
              }}
              onContentSizeChange={(width) => {
                initialChipLayout.current.contentWidth = width;
                revealInitialChip();
              }}
              horizontal
              contentInsetAdjustmentBehavior="never"
              showsHorizontalScrollIndicator={false}
              style={styles.chipsScroll}
              contentContainerStyle={styles.chipsRow}
            >
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t`Filter by who made it`}
                style={styles.sourceChips}
              >
                <Chip
                  label={t`All files`}
                  active={!madeByBots}
                  onPress={() => setMadeByBots(false)}
                />
                <Chip
                  label={t`Made by bots`}
                  active={madeByBots}
                  onPress={() => setMadeByBots(true)}
                />
              </View>
              <View style={styles.chipDivider} />
              <Chip
                label={t`All bots`}
                active={activeBotId === null}
                quiet
                onPress={() => setActiveBotId(null)}
              />
              {(bots ?? []).map((bot) => (
                <Chip
                  key={bot.id}
                  onLayout={
                    bot.id === botId && activeBotId === botId
                      ? (event) => {
                          initialChipLayout.current.chip = event.nativeEvent.layout;
                          revealInitialChip();
                        }
                      : undefined
                  }
                  label={bot.name}
                  active={activeBotId === bot.id}
                  onPress={() => setActiveBotId(bot.id)}
                  avatar={
                    <BotAvatar
                      color={bot.color}
                      avatarSet={bot.avatarSet}
                      identity={bot.id}
                      size={20}
                    />
                  }
                />
              ))}
            </ScrollView>
            {items !== null && refreshError ? (
              <Text accessibilityRole="alert" style={styles.refreshError}>
                {refreshError}
              </Text>
            ) : null}
          </View>
        }
        style={[styles.listView, sideInsets]}
        contentInsetAdjustmentBehavior="automatic"
        data={filtered ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={ArtifactSeparator}
        indicatorStyle="default"
        refreshControl={
          <InkRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => void loadMore()}
        ListEmptyComponent={
          items === null ? (
            loadError ? (
              <ErrorState inline message={loadError} />
            ) : (
              <ArtifactSkeleton />
            )
          ) : queryActive && filtered?.length === 0 && nextCursor && searchPageFailed ? (
            <ErrorState
              inline
              message={t`Could not load artifacts.`}
              onRetry={() => {
                autoFetchedCursorRef.current = null;
                setSearchPageFailed(false);
              }}
            />
          ) : queryActive &&
            filtered?.length === 0 &&
            nextCursor &&
            (loadingMore || autoFetchedCursorRef.current !== nextCursor) ? (
            <LoadingState inline />
          ) : (
            <EmptyState
              symbol={{ ios: "folder", android: "folder-open-outline" }}
              title={queryActive || madeByBots ? t`No matching artifacts` : t`No artifacts yet`}
            />
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator color={native.secondaryLabel} />
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <ArtifactRow
            item={item}
            bot={activeBotId === null && item.botId ? botsById.get(item.botId) : undefined}
            onPress={() =>
              router.push({
                pathname: "/artifact",
                params: {
                  artifactId: item.id,
                  ...(mediaGalleryParam && isMediaArtifact(item)
                    ? { gallery: mediaGalleryParam }
                    : {}),
                },
              })
            }
            onLongPress={() => confirmDelete(item)}
          />
        )}
      />
    </View>
  );
}

function ArtifactSeparator() {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.separator} />;
}

function ArtifactSkeleton() {
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  return (
    <Reveal>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={t`Loading`}>
        {[0, 1, 2, 3].map((index) => (
          <View key={index}>
            {index > 0 ? <ArtifactSeparator /> : null}
            <View style={styles.card}>
              <View style={styles.skeletonTile} />
              <View style={styles.rowBody}>
                <View style={[styles.skeletonBar, { width: "55%" }]} />
                <View style={[styles.skeletonBar, { width: "35%" }]} />
              </View>
            </View>
          </View>
        ))}
      </View>
    </Reveal>
  );
}

function Chip({
  label,
  active,
  quiet,
  onPress,
  avatar,
  onLayout,
}: {
  label: string;
  active: boolean;
  /** The default of a secondary group: selected, without the ink fill. */
  quiet?: boolean;
  onPress: () => void;
  avatar?: ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onLayout={onLayout}
      hitSlop={{ top: 6, bottom: 6 }}
      style={[styles.chip, active && (quiet ? styles.chipQuiet : styles.chipActive)]}
    >
      {avatar}
      <Text
        style={[styles.chipLabel, active && !quiet && styles.chipLabelActive]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

function isArchive(mimeType: string) {
  return (
    mimeType.includes("zip") || mimeType === "application/x-tar" || mimeType === "application/gzip"
  );
}

/** The mark of what kind of file an artifact is. */
function artifactSymbol(mimeType: string): RowSymbol {
  if (isArchive(mimeType)) return { ios: "doc.zipper", android: "archive-outline" };
  switch (artifactPreviewKind(mimeType)) {
    case "html":
      return { ios: "chevron.left.forwardslash.chevron.right", android: "code-slash-outline" };
    case "image":
      return { ios: "photo", android: "image-outline" };
    case "video":
      return { ios: "play.rectangle", android: "videocam-outline" };
    case "pdf":
      return { ios: "doc.richtext", android: "reader-outline" };
    case "markdown":
    case "text":
      return { ios: "doc.text", android: "document-text-outline" };
    case "none":
      return { ios: "doc", android: "document-outline" };
  }
}

function ArtifactRow({
  item,
  bot,
  onPress,
  onLongPress,
}: {
  item: MobileArtifactSummary;
  bot?: MobileBot;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={bot ? `${item.name}, ${bot.name}` : item.name}
      accessibilityHint={t`Long press to delete`}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.card}
    >
      <RowTile symbol={artifactSymbol(item.mimeType)} />
      <View style={styles.rowBody}>
        <Text style={styles.rowName} numberOfLines={1}>
          {item.name}
        </Text>
        {item.description ? (
          <Text style={styles.rowDescription} numberOfLines={1}>
            {item.description}
          </Text>
        ) : null}
        <View style={styles.rowFooter}>
          {bot ? (
            <>
              <BotAvatar color={bot.color} avatarSet={bot.avatarSet} identity={bot.id} size={16} />
              <Text style={styles.rowBotName} numberOfLines={1}>
                {bot.name}
              </Text>
            </>
          ) : null}
          {[artifactTypeLabel(item.mimeType), item.versionCount > 1 ? `v${item.version}` : null]
            .filter(Boolean)
            .map((meta) => (
              <Text key={meta} style={styles.rowMeta} numberOfLines={1}>
                {meta}
              </Text>
            ))}
        </View>
      </View>
      <View style={styles.rowTrailing}>
        <Text style={styles.rowTime} numberOfLines={1}>
          {formatActivityRelativeTime(item.createdAt)}
        </Text>
        <Chevron />
      </View>
    </PressableScale>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    sourceChips: { flexDirection: "row", alignItems: "center", gap: 8 },
    chipDivider: {
      width: StyleSheet.hairlineWidth,
      height: 20,
      backgroundColor: tokens.border,
      marginRight: 8,
    },
    chipsScroll: { flexGrow: 0, flexShrink: 0 },
    chipsRow: {
      flexDirection: "row",
      alignItems: "center",
      flexGrow: 0,
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 12,
    },
    chip: {
      ...shape.pill,
      flexDirection: "row",
      alignItems: "center",
      flexGrow: 0,
      flexShrink: 0,
      gap: 8,
      minHeight: 36,
      paddingHorizontal: 14,
      backgroundColor: tokens.card,
      borderWidth: 1.5,
      borderColor: "transparent",
    },
    chipActive: { backgroundColor: tokens.primary },
    chipQuiet: { backgroundColor: tokens.secondary, borderColor: tokens.mutedForeground },
    chipLabel: { ...typeScale.label, color: tokens.foreground },
    chipLabelActive: { color: tokens.primaryForeground },
    listView: { flex: 1 },
    list: { paddingBottom: 32 },
    separator: { height: 12 },
    refreshError: {
      ...typeScale.secondary,
      color: tokens.destructive,
      textAlign: "center",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    footer: { paddingVertical: 20 },
    card: {
      ...shape.card,
      marginHorizontal: 16,
      minHeight: 72,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: tokens.card,
    },
    rowBody: { flex: 1, minWidth: 0, gap: 3 },
    rowName: { ...typeScale.cardTitle, color: tokens.foreground },
    rowDescription: { ...typeScale.secondary, color: tokens.mutedForeground },
    rowFooter: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    rowBotName: { ...typeScale.caption, flexShrink: 1, color: tokens.mutedForeground },
    rowMeta: { ...typeScale.caption, flexShrink: 0, color: tokens.mutedForeground },
    rowTrailing: { flexDirection: "row", alignItems: "center", gap: 8 },
    rowTime: { ...typeScale.footnote, flexShrink: 0, color: tokens.mutedForeground },
    skeletonTile: { ...shape.tile, backgroundColor: tokens.glassFill },
    skeletonBar: { height: 12, borderRadius: 6, backgroundColor: tokens.glassFill },
  });
}
