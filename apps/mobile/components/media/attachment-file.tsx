import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { artifactPreviewKind } from "@rakazo/contracts";
import { formatFileSize } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { ComponentProps } from "react";
import { lazy, Suspense } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { openMobileArtifact } from "../../lib/artifacts/artifact-open";
import { NativeSymbol } from "../native/native-symbol";

const VideoAttachment = lazy(() => import("./video-attachment"));

type FileBlock = Extract<MessageBlock, { kind: "file" }>;

export function AttachmentLabel({
  name,
  color,
  size,
  image,
}: {
  name: string;
  color: string;
  size?: string;
  image?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: shape.circle.height,
        gap: 12,
      }}
    >
      <NativeSymbol
        ios={image ? "photo" : "doc"}
        android={image ? "image-outline" : "document-outline"}
        size={24}
        color={color}
        weight="regular"
      />
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{ ...typeScale.secondary, fontWeight: fontWeight.medium, color }}
        >
          {name}
        </Text>
        {size ? <Text style={{ ...typeScale.caption, color }}>{size}</Text> : null}
      </View>
    </View>
  );
}

export function AttachmentFile({
  attachment,
  target,
  color,
  pressableProps,
  onPreviewFile,
}: {
  attachment: FileBlock;
  target: MobileArtifactTarget;
  color: string;
  pressableProps?: Omit<ComponentProps<typeof Pressable>, "onPress" | "children">;
  onPreviewFile: (artifactId: string) => void;
}) {
  const { i18n, t } = useLingui();
  const { artifactId, mimeType, name = t`File` } = attachment;
  const size = formatFileSize(attachment.size, i18n.locale);
  const open = () => {
    if (!artifactId) return;
    if (artifactPreviewKind(mimeType ?? "") !== "none") {
      onPreviewFile(artifactId);
      return;
    }
    void openMobileArtifact(target, artifactId, name, mimeType ?? "text/plain").catch((error) =>
      Alert.alert(t`Could not open file`, errorText(error, t`Try again.`)),
    );
  };
  const file = (
    <Pressable
      {...pressableProps}
      accessibilityRole={artifactId ? "button" : undefined}
      onPress={artifactId ? open : undefined}
      style={dimOnPress()}
    >
      <AttachmentLabel color={color} name={name} size={size || undefined} />
    </Pressable>
  );
  if (!artifactId || !mimeType || artifactPreviewKind(mimeType) !== "video") return file;
  return (
    <Suspense fallback={file}>
      <VideoAttachment
        key={JSON.stringify([target, artifactId, mimeType])}
        target={target}
        artifactId={artifactId}
        mimeType={mimeType}
        name={name}
        pressableProps={pressableProps}
        fallback={file}
      />
    </Suspense>
  );
}
