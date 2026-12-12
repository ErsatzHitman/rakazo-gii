import { t } from "@lingui/core/macro";
import type { ReplyPreview } from "@rakazo/contracts";
import { isPageOriginReply, replyLineLabel } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { Pressable, Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { ReplyThumbnail } from "../composer/reply-thumbnail";
import { NativeSymbol } from "../native/native-symbol";
export function ReplyLine({
  targetId,
  quote,
  preview,
  author,
  fallbackText,
  threadTarget,
  onJump,
}: {
  targetId?: string;
  quote?: string;
  preview?: ReplyPreview | null;
  author: string;
  fallbackText?: string;
  threadTarget?: MobileArtifactTarget;
  onJump?: (id: string) => void;
}) {
  if (!targetId && quote == null) return null;
  if (isPageOriginReply({ replyQuote: quote, replyPreview: preview })) return null;
  const unavailable = preview === null || !targetId;
  const text = replyLineLabel({ replyQuote: quote, replyPreview: preview }, fallbackText, {
    photo: t`Photo`,
    attachment: t`Attachment`,
  });
  const tokens = mobileTokens();
  return (
    <Pressable
      accessibilityRole={unavailable ? "text" : "button"}
      onPress={
        unavailable
          ? undefined
          : () => {
              if (targetId) onJump?.(targetId);
            }
      }
      style={dimOnPress({
        ...shape.option,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginBottom: 6,
        paddingVertical: 6,
        paddingHorizontal: 12,
        minHeight: shape.circle.height,
        backgroundColor: tokens.card,
      })}
    >
      {unavailable ? null : (
        <NativeSymbol
          ios="arrowshape.turn.up.left"
          android="arrow-undo"
          size={16}
          color={tokens.mutedForeground}
        />
      )}
      {unavailable ? null : (
        <ReplyThumbnail attachment={preview?.attachment} threadTarget={threadTarget} />
      )}
      <Text
        numberOfLines={2}
        selectable={false}
        style={{ flexShrink: 1, color: tokens.mutedForeground, ...typeScale.caption }}
      >
        {unavailable ? (
          t`Original message unavailable`
        ) : (
          <>
            <Text style={{ fontWeight: fontWeight.semibold, color: tokens.foreground }}>
              {author}
            </Text>
            {`: ${text}`}
          </>
        )}
      </Text>
    </Pressable>
  );
}
