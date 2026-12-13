import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { replyAttachment } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useContext, useLayoutEffect, useState } from "react";
import { Image, Platform, Pressable, ScrollView, Text, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  FadeOut,
  interpolate,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  ZoomIn,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MobileMessage } from "../../lib/api/mobile-types";
import { mobileTokens } from "../../lib/appearance/appearance";
import { motion } from "../../lib/appearance/motion";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { CallKeyboardContext } from "../../lib/calls/call-keyboard-context";
import type { ThreadColumnPadding } from "../../lib/thread/scroll/thread-edges";
import type { PendingAttachment } from "../../lib/thread/send/thread-attachments";
import { previewMessageText } from "../../lib/thread/thread-message-text";
import { ComposerAccessory } from "../composer/composer-accessory";
import { ComposerReplyPreview } from "../composer/composer-reply-preview";
import { ReplyDismissButton } from "../composer/reply-dismiss-button";
import { NativeSymbol } from "../native/native-symbol";
import { ThreadEdgeFade } from "./thread-edge-fade";

/** The composer card's corner less its inset, so wells inside it round in step with it. */
const WELL_RADIUS = shape.composer.borderRadius - 8;

/**
 * Holds the composer above the keyboard, and gives it the reply being written and the draft's
 * attachments to show in its card above the text.
 */
export function ThreadComposerDock({
  hidden,
  headerHeight,
  keyboardProgress,
  columnPadding,
  notice,
  onHeight,
  replyTarget,
  replyAuthor,
  replyQuote,
  threadTarget,
  onDismissReply,
  attachmentNotice,
  attachments,
  onRemoveAttachment,
  selectionBar,
  children,
}: {
  hidden?: boolean;
  headerHeight: number;
  /** Frame by frame, including a swipe that drags the keyboard down. */
  keyboardProgress: SharedValue<number>;
  columnPadding: ThreadColumnPadding;
  /** Shown above the reply, as part of the dock. */
  notice: ReactNode;
  /** Resting height for platforms where this dock overlays the transcript. */
  onHeight: (height: number) => void;
  replyTarget: MobileMessage | null;
  replyAuthor: string;
  replyQuote: string | null;
  threadTarget?: MobileArtifactTarget;
  onDismissReply: () => void;
  attachmentNotice: string | null;
  attachments: readonly PendingAttachment[];
  onRemoveAttachment: (id: string) => void;
  /** Takes the composer's place while messages are being chosen; the composer stays mounted. */
  selectionBar?: ReactNode;
  children: ReactNode;
}) {
  const tokens = mobileTokens();
  const { t } = useLingui();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  // An attachment grows into the tray, leaves quickly, and its neighbours slide to close the gap.
  const chipEnter = ZoomIn.duration(motion.duration.quick)
    .easing(motion.easing.out)
    .withInitialValues({ transform: [{ scale: 0.96 }] });
  const chipExit = FadeOut.duration(motion.duration.press);
  const chipMove = LinearTransition.duration(motion.duration.quick).easing(motion.easing.out);
  const rootOwnsBottom = useContext(CallKeyboardContext);
  const isAndroid = Platform.OS === "android";
  // An iPhone window that runs the screen's full height, status bar to home indicator, rests the
  // input on the safe area as system apps do. Other iOS windows (landscape, iPad, one pane of a
  // dual-screen phone) keep it just above the indicator.
  const fullHeightPhone = Platform.OS === "ios" && !Platform.isPad && insets.top > 0;
  const composerRestingPadding = rootOwnsBottom
    ? 12
    : fullHeightPhone
      ? insets.bottom
      : Platform.OS === "ios"
        ? Math.max(insets.bottom - 14, 8)
        : Math.max(insets.bottom + 12, 24);
  // Hands the composer from the keyboard to the safe area as the keyboard moves, so it never
  // dips into the home indicator and then jumps back up.
  const composerKeyboardPadding = useAnimatedStyle(() => ({
    paddingBottom: interpolate(keyboardProgress.value, [0, 1], [composerRestingPadding, 12]),
  }));

  // The fade meets the tools even when a reply, large type or a wrapped draft grows the card.
  const [controlsHeight, setControlsHeight] = useState(0);
  const fadeHeight = useAnimatedStyle(() => ({
    height:
      interpolate(keyboardProgress.value, [0, 1], [composerRestingPadding, 12]) +
      controlsHeight / 2,
  }));

  // A read-only chat has no composer, but its messages can still be chosen and copied.
  const controlsShown = !hidden || Boolean(selectionBar);
  const [noticeHeight, setNoticeHeight] = useState(0);
  useLayoutEffect(() => {
    if (isAndroid) return;
    onHeight(noticeHeight + (controlsShown ? controlsHeight + composerRestingPadding : 0));
  }, [isAndroid, composerRestingPadding, controlsHeight, controlsShown, noticeHeight, onHeight]);

  const accessory =
    replyTarget || attachmentNotice || attachments.length ? (
      <View style={{ gap: 8, marginBottom: 2 }}>
        {replyTarget ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              minHeight: 52,
              borderRadius: WELL_RADIUS,
              borderCurve: "continuous",
              paddingStart: 12,
              paddingEnd: 4,
              paddingVertical: 4,
              backgroundColor: tokens.composerHover,
            }}
          >
            <ComposerReplyPreview
              author={replyAuthor}
              quote={replyQuote}
              text={previewMessageText(replyTarget)}
              attachment={replyAttachment(replyTarget.blocks)}
              threadTarget={threadTarget}
            />
            <ReplyDismissButton onPress={onDismissReply} />
          </View>
        ) : null}
        {attachmentNotice ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={{ ...typeScale.caption, color: tokens.composerForeground, paddingHorizontal: 8 }}
          >
            {attachmentNotice}
          </Text>
        ) : null}
        {attachments.length ? (
          // Keep the text box and Send reachable when a deployment allows many files at once.
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: 8 }}
          >
            {attachments.map((attachment) => (
              <Animated.View
                key={attachment.id}
                entering={reducedMotion ? undefined : chipEnter}
                exiting={reducedMotion ? undefined : chipExit}
                layout={reducedMotion ? undefined : chipMove}
                style={{
                  ...shape.pill,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingStart: attachment.previewUri ? 6 : 12,
                  backgroundColor: tokens.composerHover,
                }}
              >
                {attachment.previewUri ? (
                  <Image
                    source={{ uri: attachment.previewUri }}
                    accessible={false}
                    accessibilityIgnoresInvertColors
                    style={{ width: 32, height: 32, borderRadius: 8 }}
                  />
                ) : (
                  <NativeSymbol
                    ios="paperclip"
                    android="attach"
                    size={16}
                    color={tokens.composerMuted}
                  />
                )}
                <Text
                  ellipsizeMode="middle"
                  style={{ ...typeScale.label, color: tokens.composerForeground, maxWidth: 140 }}
                  numberOfLines={1}
                >
                  {attachment.name}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t`Remove ${ph({ name: attachment.name })}`}
                  onPress={() => onRemoveAttachment(attachment.id)}
                  style={dimOnPress({
                    ...shape.circle,
                    alignItems: "center",
                    justifyContent: "center",
                  })}
                >
                  <NativeSymbol
                    ios="xmark"
                    android="close"
                    size={13}
                    color={tokens.composerMuted}
                  />
                </Pressable>
              </Animated.View>
            ))}
          </ScrollView>
        ) : null}
      </View>
    ) : null;

  const columnMargins = isAndroid
    ? { marginStart: columnPadding.paddingStart, marginEnd: columnPadding.paddingEnd }
    : undefined;
  const dock = (
    <>
      <ScrollView
        style={[{ flexGrow: 0, flexShrink: 1, maxHeight: "25%" }, columnMargins]}
        keyboardShouldPersistTaps="handled"
        onLayout={
          isAndroid ? undefined : (event) => setNoticeHeight(event.nativeEvent.layout.height)
        }
      >
        {notice}
      </ScrollView>
      <Animated.View
        pointerEvents="box-none"
        style={[
          { display: controlsShown ? "flex" : "none", flexShrink: 1, justifyContent: "flex-end" },
          columnMargins,
          composerKeyboardPadding,
        ]}
      >
        <View
          pointerEvents="box-none"
          style={{ flexShrink: 1, justifyContent: "flex-end" }}
          onLayout={
            isAndroid ? undefined : (event) => setControlsHeight(event.nativeEvent.layout.height)
          }
        >
          {selectionBar}
          <View
            pointerEvents="box-none"
            style={{
              display: selectionBar || hidden ? "none" : "flex",
              flexShrink: 1,
              justifyContent: "flex-end",
            }}
          >
            <ComposerAccessory value={accessory}>{children}</ComposerAccessory>
          </View>
        </View>
      </Animated.View>
    </>
  );
  // Direct siblings let the list follow the animated padding and keep the notice's
  // percentage cap relative to the entire keyboard-adjusted pane, even in landscape.
  if (isAndroid) return dock;
  return (
    <View
      pointerEvents="box-none"
      style={[
        {
          position: "absolute",
          left: 0,
          right: 0,
          top: headerHeight,
          bottom: 0,
          justifyContent: "flex-end",
        },
        columnPadding,
      ]}
    >
      {controlsShown ? <ThreadEdgeFade edge="bottom" style={fadeHeight} /> : null}
      {dock}
    </View>
  );
}
