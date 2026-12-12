import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { NativeStackNavigationProp } from "expo-router";
import { useFocusEffect, useNavigation, useRouter } from "expo-router";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import {
  AccessibilityInfo,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { RowTile } from "../components/ui/row-accessories";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/screen-state";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance/appearance";
import { dimOnPress } from "../lib/appearance/press";
import { fieldFocusRing, iconSize, shape } from "../lib/appearance/shape";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { useUiLocale } from "../lib/i18n/i18n";
import { readableGutters } from "../lib/layout/adaptive-layout";
import { useContentBottomInset } from "../lib/layout/content-bottom-inset";
import { usePaneWidth } from "../lib/layout/pane-layout";
import { native, useThemedStyles } from "../lib/native/native";
import { HighlightedText } from "../lib/search/search-highlight";
import type { SearchSheetRow } from "../lib/search/search-sheet";
import { searchSheetRows } from "../lib/search/search-sheet";
import { useSearch } from "../lib/search/use-search";

const kindIcons = {
  conversation: { ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline" },
  message: { ios: "bubble.left", android: "chatbubble-outline" },
  file: { ios: "doc", android: "document-outline" },
  link: { ios: "link", android: "link-outline" },
  routine: { ios: "clock.arrow.circlepath", android: "time-outline" },
} as const;

export default function SearchSheet() {
  const { t } = useLingui();
  const locale = useUiLocale();
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const styles = useThemedStyles(createStyles);
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const insets = useSafeAreaInsets();
  const contentBottomInset = useContentBottomInset();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  const gutters = readableGutters(usePaneWidth(), insets);
  const field = useRef<TextInputInstance>(null);
  const opening = useRef(false);
  const attempt = useRef(0);
  const focused = useRef(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [query, setQuery] = useState("");
  const { hits, loading, error, retry } = useSearch(query);
  const rows = useMemo(() => searchSheetRows(query, hits), [query, hits, locale]);
  // The search field keeps focus, so tell screen readers once when a typed query finishes with no
  // rows. Keyed to the loading edge: `loading` only falls after a response, so a query typed before
  // its debounce ends (or cleared mid-search) is never announced.
  const searching = useRef(false);
  useEffect(() => {
    if (loading) {
      searching.current = true;
    } else if (searching.current) {
      searching.current = false;
      if (query.trim() && !error && rows.length === 0) {
        AccessibilityInfo.announceForAccessibility(t`No results`);
      }
    }
  }, [loading]);

  const cancelOpen = useCallback(() => {
    attempt.current += 1;
    focused.current = false;
    opening.current = true;
  }, []);

  useFocusEffect(
    useCallback(() => {
      const arm = () => {
        focused.current = true;
        opening.current = false;
      };
      arm();
      // A native dismissal blurs the sheet only once its animation ends, so a pending open is
      // cancelled as soon as the sheet starts closing, and re-armed if the gesture is abandoned.
      const unsubscribe = navigation.addListener("transitionStart", (event) => {
        if (event.data.closing) cancelOpen();
        else arm();
      });
      return () => {
        cancelOpen();
        unsubscribe();
      };
    }, [navigation, cancelOpen]),
  );

  // Native formSheet may finish attaching after TextInput's autoFocus runs.
  useTimeout(() => {
    if (focused.current && !opening.current) field.current?.focus();
  }, 350);

  const open = async (row: SearchSheetRow) => {
    if (!focused.current || opening.current) return;
    opening.current = true;
    const currentAttempt = ++attempt.current;
    try {
      await KeyboardController.dismiss();
      if (!focused.current || attempt.current !== currentAttempt) return;
      // The conversation is the screen under this sheet: close the sheet onto it, keeping the
      // message to jump to.
      if (row.destination.pathname === "/") router.dismissTo(row.destination);
      else router.replace(row.destination);
    } finally {
      if (attempt.current === currentAttempt) opening.current = false;
    }
  };

  // Preserve this container so the native sheet does not stretch the list over the header.
  return (
    <View
      collapsable={false}
      style={[styles.screen, { paddingTop: Platform.OS === "ios" ? 16 : insets.top + 8 }]}
    >
      <View
        style={[styles.top, { marginLeft: 16 + gutters.left, marginRight: 16 + gutters.right }]}
      >
        <GlassIconButton
          testID="search-sheet-close"
          accessibilityLabel={t`Close`}
          ios="xmark"
          android="close"
          onPress={() => {
            cancelOpen();
            router.back();
          }}
        />
        <View style={[styles.fieldBox, inputFocused && { borderColor: tokens.ring }]}>
          <NativeSymbol
            ios="magnifyingglass"
            android="search"
            size={iconSize.circle}
            color={tokens.mutedForeground}
          />
          <TextInput
            ref={field}
            testID="search-sheet-field"
            accessibilityLabel={t`Search`}
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder={t`Search`}
            placeholderTextColor={tokens.mutedForeground}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityRole="search"
            returnKeyType="search"
            keyboardAppearance={appearance}
            clearButtonMode="while-editing"
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
            cursorColor={tokens.primary}
            style={styles.field}
          />
          {Platform.OS === "android" && query ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Clear`}
              onPress={() => {
                setQuery("");
                field.current?.focus();
              }}
              style={dimOnPress(styles.clear)}
            >
              <NativeSymbol
                ios="xmark.circle.fill"
                android="close-circle"
                size={iconSize.circle}
                color={tokens.mutedForeground}
              />
            </Pressable>
          ) : null}
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingLeft: 8 + gutters.left,
          paddingRight: 8 + gutters.right,
          paddingBottom: contentBottomInset + 16,
        }}
        ItemSeparatorComponent={ResultSeparator}
        ListEmptyComponent={
          error || !query.trim() ? undefined : loading ? (
            <LoadingState inline />
          ) : (
            <EmptyState
              inline
              symbol={{ ios: "magnifyingglass", android: "search-outline" }}
              title={t`No results`}
            />
          )
        }
        ListFooterComponent={
          error ? <ErrorState inline message={error} onRetry={retry} /> : undefined
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[item.title, item.label, item.preview].filter(Boolean).join(", ")}
            onPress={() => void open(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <RowTile symbol={kindIcons[item.kind]} />
            <View style={styles.body}>
              <View style={styles.titleLine}>
                <HighlightedText
                  numberOfLines={2}
                  text={item.title}
                  query={query}
                  style={styles.name}
                  highlightStyle={styles.nameMatch}
                />
                <Text style={styles.kind}>{item.label}</Text>
              </View>
              {item.preview ? (
                <HighlightedText
                  numberOfLines={2}
                  text={item.preview}
                  query={query}
                  style={styles.preview}
                  highlightStyle={styles.previewMatch}
                />
              ) : null}
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const RESULT_GAP = 12;
const ROW_INSET = 8;

function ResultSeparator() {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.separator} />;
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    top: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 },
    fieldBox: {
      ...shape.field,
      flex: 1,
      borderWidth: fieldFocusRing,
      borderColor: tokens.input,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingStart: shape.row.paddingHorizontal,
      paddingEnd: Platform.OS === "ios" ? 8 : 4,
      backgroundColor: tokens.card,
    },
    field: {
      flex: 1,
      minHeight: shape.circle.height,
      paddingHorizontal: 0,
      paddingVertical: 10,
      color: tokens.foreground,
      fontSize: typeScale.body.fontSize,
      writingDirection: "auto",
    },
    clear: { ...shape.circle, alignItems: "center", justifyContent: "center" },
    // Rows sit on the canvas; the press lights a rounded well behind the whole row.
    row: {
      ...shape.option,
      minHeight: shape.row.minHeight,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: RESULT_GAP,
      paddingHorizontal: ROW_INSET,
      paddingVertical: 14,
    },
    rowPressed: { backgroundColor: tokens.card },
    separator: {
      marginStart: ROW_INSET + shape.tile.width + RESULT_GAP,
      marginEnd: ROW_INSET,
      height: StyleSheet.hairlineWidth,
      backgroundColor: tokens.border,
    },
    body: { flex: 1, minWidth: 0, gap: 4, alignSelf: "center" },
    titleLine: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, alignItems: "baseline" },
    name: {
      flexBasis: 150,
      flexGrow: 1,
      flexShrink: 1,
      ...typeScale.body,
      fontWeight: fontWeight.medium,
      color: tokens.foreground,
      writingDirection: "auto",
    },
    nameMatch: { fontWeight: fontWeight.bold },
    kind: { ...typeScale.caption, flexShrink: 1, color: tokens.mutedForeground },
    preview: {
      ...typeScale.secondary,
      color: tokens.mutedForeground,
      writingDirection: "auto",
    },
    previewMatch: { color: tokens.foreground, fontWeight: fontWeight.medium },
  });
}
