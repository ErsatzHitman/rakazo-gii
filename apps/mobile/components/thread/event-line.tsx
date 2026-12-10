import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/native";
import { typeScale } from "@rakazo/ui-tokens";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { mobileTokens } from "../../lib/appearance/appearance";
import { motion } from "../../lib/appearance/motion";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useResolvedAppearance } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import type { MessageActionProps } from "./message-bubble";

/**
 * One quiet line for something an agent did in the chat: a leading glyph, what happened and a
 * chevron. Tapping it opens what was said underneath, in place.
 */
export function AgentEventLine({
  label,
  detail,
  expanded,
  onToggle,
  actionProps,
}: {
  label: string;
  detail?: string;
  expanded: boolean;
  onToggle: () => void;
  actionProps: MessageActionProps;
}) {
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const { t } = useLingui();
  const reducedMotion = useReducedMotion();
  const turn = useSharedValue(expanded ? 90 : 0);
  useEffect(() => {
    const to = expanded ? 90 : 0;
    turn.value = reducedMotion ? to : withTiming(to, { duration: motion.duration.quick });
  }, [expanded, reducedMotion, turn]);
  const chevronStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
  return (
    <Pressable
      {...actionProps}
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityLabel={expanded ? t`Hide ${label}` : t`Show ${label}`}
      accessibilityState={{ expanded }}
      style={dimOnPress({ width: "100%", paddingVertical: 6 })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 }}>
        <NativeSymbol
          ios="arrow.left.arrow.right"
          android="swap-horizontal"
          size={14}
          color={tokens.mutedForeground}
        />
        <Text
          numberOfLines={expanded ? undefined : 1}
          style={{ flexShrink: 1, color: tokens.mutedForeground, ...typeScale.secondary }}
        >
          {label}
        </Text>
        {detail ? (
          <Animated.View style={chevronStyle}>
            <NativeSymbol
              ios="chevron.forward"
              android="chevron-forward"
              size={12}
              color={tokens.faintForeground}
            />
          </Animated.View>
        ) : null}
      </View>
      {expanded && detail ? (
        <View
          style={{
            ...shape.card,
            width: "100%",
            marginTop: 8,
            backgroundColor: tokens.card,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
            {detail}
          </ChatMarkdown>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A message that came in from a messaging app, set apart as a centred note in the chat. */
export function ChannelMessageLine({
  source,
  from,
  text,
  actionProps,
}: {
  source: string;
  from: string;
  text: string;
  actionProps: MessageActionProps;
}) {
  const tokens = mobileTokens();
  return (
    <Pressable
      {...actionProps}
      style={{ width: "100%", paddingVertical: 6, alignItems: "center", gap: 2 }}
    >
      <Text style={{ color: tokens.faintForeground, ...typeScale.footnote, textAlign: "center" }}>
        {source}
      </Text>
      <Text style={{ color: tokens.mutedForeground, ...typeScale.caption, textAlign: "center" }}>
        {from}: {text}
      </Text>
    </Pressable>
  );
}
