import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ComposerMention } from "@rakazo/core";
import { mentionChipKey } from "@rakazo/core";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { typeScale } from "@rakazo/ui-tokens";
import type { Ref } from "react";
import type { ScrollViewInstance, ViewStyle } from "react-native";
import { I18nManager, Pressable, ScrollView, Text, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { BotAvatar } from "../bots/bot-avatar";
import { NativeSymbol } from "../native/native-symbol";

const MENTION_ROW_HEIGHT = 48;
const MENTION_ROW_PADDING = 16;
const MENTION_ROW_GAP = 12;
const MENTION_AVATAR_SIZE = 24;

/**
 * The menu of suggestions that opens over the composer while someone types `@` or `/`: a
 * large-radius popover card with a hairline, so it stays distinct from the messages under it.
 */
export function composerPickerStyle(tokens: ColorTokens): ViewStyle {
  return {
    flexGrow: 0,
    flexShrink: 1,
    marginTop: 12,
    ...shape.card,
    borderWidth: 0.5,
    borderColor: tokens.glassStroke,
    backgroundColor: tokens.popover,
    overflow: "hidden",
  };
}

export function ComposerMentionPicker({
  mentions,
  highlightedIndex,
  scrollRef,
  onRowLayout,
  onPick,
}: {
  mentions: ComposerMention[];
  highlightedIndex: number | null;
  scrollRef: Ref<ScrollViewInstance>;
  onRowLayout: (index: number, y: number) => void;
  onPick: (mention: ComposerMention) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <ScrollView
      ref={scrollRef}
      testID="mention-picker"
      keyboardShouldPersistTaps="handled"
      style={composerPickerStyle(tokens)}
    >
      {mentions.map((mention, index) => (
        <View
          key={mentionChipKey(mention)}
          onLayout={(event) => {
            onRowLayout(index, event.nativeEvent.layout.y);
          }}
        >
          {index > 0 ? (
            <View
              style={{
                height: 0.5,
                marginStart: MENTION_ROW_PADDING + MENTION_AVATAR_SIZE + MENTION_ROW_GAP,
                backgroundColor: tokens.border,
              }}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t`@${ph({ name: mention.name })}`}
            accessibilityState={{ selected: index === highlightedIndex }}
            onPress={() => onPick(mention)}
            style={dimOnPress({
              flexDirection: "row",
              alignItems: "center",
              gap: MENTION_ROW_GAP,
              minHeight: MENTION_ROW_HEIGHT,
              paddingHorizontal: MENTION_ROW_PADDING,
              backgroundColor: index === highlightedIndex ? tokens.secondary : undefined,
            })}
          >
            <MentionOptionIcon mention={mention} />
            <Text
              numberOfLines={1}
              style={{ ...typeScale.body, flexShrink: 1, color: tokens.foreground }}
            >
              {mention.name}
            </Text>
            {mention.kind === "routine" || mention.kind === "connector" ? (
              <Text
                numberOfLines={1}
                style={{
                  ...typeScale.caption,
                  flex: 1,
                  textAlign: I18nManager.isRTL ? "left" : "right",
                  color: tokens.mutedForeground,
                }}
              >
                {mention.subtitle}
              </Text>
            ) : null}
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

function MentionOptionIcon({ mention }: { mention: ComposerMention }) {
  const tokens = useMobileTokens();
  if (mention.kind === "bot") {
    return (
      <BotAvatar
        color={mention.color ?? tokens.mutedForeground}
        avatarSet={mention.avatarSet}
        identity={mention.id}
        size={MENTION_AVATAR_SIZE}
      />
    );
  }
  const symbol =
    mention.kind === "routine"
      ? ({ ios: "clock", android: "time-outline" } as const)
      : mention.kind === "connector"
        ? ({ ios: "puzzlepiece.extension", android: "extension-puzzle-outline" } as const)
        : ({ ios: "person.3", android: "people-outline" } as const);
  return (
    <View
      style={{
        width: MENTION_AVATAR_SIZE,
        height: MENTION_AVATAR_SIZE,
        borderRadius: MENTION_AVATAR_SIZE / 2,
        backgroundColor: tokens.muted,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <NativeSymbol
        ios={symbol.ios}
        android={symbol.android}
        size={14}
        color={tokens.mutedForeground}
      />
    </View>
  );
}
