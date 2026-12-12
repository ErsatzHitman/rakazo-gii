import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ReplyPreview } from "@rakazo/contracts";
import { replyLabel } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { ReplyThumbnail } from "./reply-thumbnail";

export function ComposerReplyPreview({
  author,
  quote,
  text,
  attachment,
  threadTarget,
}: {
  author: string;
  quote?: string | null;
  text: string;
  attachment?: ReplyPreview["attachment"];
  threadTarget?: MobileArtifactTarget;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const preview = replyLabel(quote, text, attachment, {
    photo: t`Photo`,
    attachment: t`Attachment`,
  });
  return (
    <>
      <ReplyThumbnail attachment={attachment} threadTarget={threadTarget} />
      <View
        accessible
        accessibilityLabel={t`Replying to ${ph({ replyName: author })}`}
        accessibilityValue={{ text: preview }}
        style={{ flex: 1, minWidth: 0 }}
      >
        <Text style={{ ...typeScale.label, color: tokens.composerForeground }} numberOfLines={1}>
          {author}
        </Text>
        <Text style={{ ...typeScale.secondary, color: tokens.composerMuted }} numberOfLines={1}>
          {preview}
        </Text>
      </View>
    </>
  );
}
