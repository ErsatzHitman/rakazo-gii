import { useLingui } from "@lingui/react/macro";
import type { VoiceChatGroup } from "@rakazo/core";
import {
  mergeCallTranscript,
  speechFromBlocks,
  voiceChatDuration,
  voiceChatSummary,
} from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { Fragment, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MobileMessage } from "../../lib/api/mobile-types";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { canSelectMessage } from "../../lib/messages/message-selection";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type CallTurn = {
  key: string;
  role: "user" | "bot";
  text: string;
  /** The thread message the turn came from; absent for a turn only the call's marker holds. */
  message?: MobileMessage;
};

/** The call's turns: its messages, with a live call's own transcript from the marker merged in. */
function callTurns(group: VoiceChatGroup<MobileMessage>): CallTurn[] {
  const own = group.messages.flatMap((message) => {
    // The marker is the card's summary line, never a transcript turn.
    if (message === group.marker) return [];
    const text = speechFromBlocks(message.blocks).trim();
    if (!text) return [];
    const role: CallTurn["role"] = message.role === "user" ? "user" : "bot";
    return [{ key: message.id, role, text, message, at: message.createdAt }];
  });
  const block = group.marker?.blocks[0];
  if (block?.kind !== "voice_call" || !block.transcript?.length) return own;
  const merged = mergeCallTranscript(
    own.map(({ role, text, at }) => ({ role, text, at })),
    group.marker,
  );
  let next = 0;
  return merged.map((line, index) => {
    const candidate = own[next];
    if (candidate && candidate.role === line.role && candidate.text === line.text) {
      next += 1;
      return candidate;
    }
    return { key: `marker-${index}`, role: line.role, text: line.text };
  });
}

/** One call's exchange, collapsed to a card; expanding it shows the transcript. */
export function VoiceChatCard({
  group,
  selectedIds = null,
  onToggleSelection,
  onStartSelection,
}: {
  group: VoiceChatGroup<MobileMessage>;
  /** The messages chosen to copy together; null while not choosing. */
  selectedIds?: ReadonlySet<string> | null;
  onToggleSelection?: (message: MobileMessage) => void;
  /** Long-pressing a turn starts choosing, as a message's menu does elsewhere. */
  onStartSelection?: (message: MobileMessage) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  // The list remounts cards scrolled out of view; one holding chosen turns comes back open.
  const [open, setOpen] = useState(() =>
    group.messages.some((message) => selectedIds?.has(message.id)),
  );
  const summary = voiceChatSummary(group);
  const title = t`Voice chat`;
  const duration = clock(voiceChatDuration(group));
  return (
    <View style={[styles.card, { backgroundColor: tokens.card }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          open
            ? t`Hide transcript: ${title}, ${duration}`
            : t`Show transcript: ${title}, ${duration}`
        }
        accessibilityState={{ expanded: open }}
        onPress={() => {
          // Turns that are no longer shown must not stay chosen for the copy.
          if (open && selectedIds && onToggleSelection) {
            for (const message of group.messages) {
              if (selectedIds.has(message.id)) onToggleSelection(message);
            }
          }
          setOpen((wasOpen) => !wasOpen);
        }}
        style={dimOnPress(styles.header)}
      >
        <NativeSymbol ios="waveform" android="pulse-outline" size={20} color={tokens.foreground} />
        <Text style={[styles.title, { color: tokens.foreground }]}>{title}</Text>
        <Text style={[styles.duration, { color: tokens.mutedForeground }]}>{duration}</Text>
        <NativeSymbol
          ios={open ? "chevron.up" : "chevron.down"}
          android={open ? "chevron-up" : "chevron-down"}
          size={16}
          color={tokens.mutedForeground}
        />
      </Pressable>
      {open ? (
        <View style={styles.transcript}>
          {callTurns(group).map(({ key, role, text, message }) => {
            const turn =
              role === "user" ? (
                <Text
                  style={[
                    styles.user,
                    { backgroundColor: tokens.chatUser, color: tokens.chatUserForeground },
                  ]}
                >
                  {text}
                </Text>
              ) : (
                <Text style={[styles.bot, { color: tokens.foreground }]}>{text}</Text>
              );
            if (!message) return <Fragment key={key}>{turn}</Fragment>;
            if (!selectedIds && onStartSelection && canSelectMessage(message)) {
              return (
                <Pressable
                  key={message.id}
                  accessibilityActions={[{ name: "selectMessages", label: t`Select messages` }]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === "selectMessages")
                      onStartSelection(message);
                  }}
                  onLongPress={() => onStartSelection(message)}
                  style={dimOnPress()}
                >
                  {turn}
                </Pressable>
              );
            }
            if (!selectedIds || !onToggleSelection || !canSelectMessage(message)) {
              return <Fragment key={message.id}>{turn}</Fragment>;
            }
            const selected = selectedIds.has(message.id);
            return (
              <Pressable
                key={message.id}
                accessibilityRole="checkbox"
                accessibilityLabel={text}
                accessibilityState={{ checked: selected }}
                onPress={() => onToggleSelection(message)}
                style={dimOnPress(styles.choosable)}
              >
                <NativeSymbol
                  ios={selected ? "checkmark.circle.fill" : "circle"}
                  android={selected ? "checkmark-circle" : "ellipse-outline"}
                  size={22}
                  color={selected ? tokens.primary : tokens.mutedForeground}
                />
                <View style={styles.choosableTurn} pointerEvents="none">
                  {turn}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : summary ? (
        <Text numberOfLines={2} style={[styles.summary, { color: tokens.mutedForeground }]}>
          {summary}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...shape.card, alignSelf: "stretch", paddingHorizontal: shape.row.paddingHorizontal },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: (shape.circle.height - typeScale.cardTitle.lineHeight) / 2,
    minHeight: shape.circle.height,
  },
  title: { ...typeScale.cardTitle, flex: 1 },
  duration: { ...typeScale.caption, fontVariant: ["tabular-nums"] },
  summary: {
    paddingBottom: 12,
    ...typeScale.secondary,
    writingDirection: "auto",
  },
  transcript: { paddingBottom: 16, gap: 12 },
  choosable: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: shape.circle.height },
  choosableTurn: { flex: 1 },
  user: {
    ...shape.bubble,
    ...typeScale.secondary,
    alignSelf: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 8,
    overflow: "hidden",
    writingDirection: "auto",
  },
  bot: { ...typeScale.secondary, writingDirection: "auto" },
});
