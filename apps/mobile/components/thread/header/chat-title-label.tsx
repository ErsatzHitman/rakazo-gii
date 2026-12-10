import { MAX_FONT_SCALE } from "@rakazo/ui-tokens";
import { useRef } from "react";
import type { TextStyle } from "react-native";
import { Platform } from "react-native";
import Animated, { FadeIn, FadeOut, useReducedMotion } from "react-native-reanimated";

/** How long a placeholder title takes to cross-fade into the real name. */
export const CHAT_TITLE_FADE_MS = 180;

/**
 * A chat title's name, shown at once when the chat opens. Only when the chat opened with a
 * placeholder ("Bot", before its name is known) does it cross-fade into the real name: the
 * placeholder fades out where it was while the name fades in. Reduce Motion skips both fades.
 * Android swaps without them: a fade in its native header can leave the name at zero opacity.
 */
export function ChatTitleLabel({
  label,
  placeholder,
  style,
}: {
  label: string;
  placeholder: boolean;
  style: TextStyle;
}) {
  const openedWithPlaceholder = useRef(placeholder).current;
  const reducedMotion = useReducedMotion();
  const fades = Platform.OS === "ios" && !reducedMotion;
  return (
    <Animated.Text
      key={placeholder ? "placeholder" : "name"}
      entering={
        fades && openedWithPlaceholder && !placeholder
          ? FadeIn.duration(CHAT_TITLE_FADE_MS)
          : undefined
      }
      exiting={fades && placeholder ? FadeOut.duration(CHAT_TITLE_FADE_MS) : undefined}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      numberOfLines={1}
      style={style}
    >
      {label}
    </Animated.Text>
  );
}
