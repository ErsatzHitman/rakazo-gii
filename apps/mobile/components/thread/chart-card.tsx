import type { MessageBlock } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { usePaneWidth } from "../../lib/layout/pane-layout";
import { fitImageSize } from "../../lib/messages/inline-image";
import { queryClient, rpcQuery } from "../../lib/query/query";
import type { MessageActionProps } from "./message-bubble";

type ChartBlock = Extract<MessageBlock, { kind: "chart" }>;

const MAX_CHART_HEIGHT = 420;
const MAX_CHART_WIDTH = 520;

/**
 * A chart block drawn by the server, since Observable Plot needs a DOM the app does not have. The
 * image never changes for a stored message, so it is read once. While it cannot be shown, the
 * message's own text stands in for it.
 */
export function ChartCard({
  block,
  blockIndex,
  messageId,
  target,
  actionProps,
  fallback,
}: {
  block: ChartBlock;
  blockIndex: number;
  messageId: string;
  target: MobileArtifactTarget;
  actionProps: MessageActionProps;
  fallback: ReactNode;
}) {
  const tokens = mobileTokens();
  const paneWidth = usePaneWidth();
  const { data, isError } = useQuery(
    {
      ...rpcQuery("threads/chartImage", { ...target, messageId, blockIndex }),
      staleTime: Number.POSITIVE_INFINITY,
    },
    queryClient,
  );
  if (isError) return fallback;
  if (!data) {
    return (
      <View style={[styles.loading, { backgroundColor: tokens.muted }]}>
        <ActivityIndicator color={tokens.mutedForeground} accessibilityLabel={block.name} />
      </View>
    );
  }
  const size = fitImageSize(
    data,
    Math.min(Math.round(paneWidth * 0.84), MAX_CHART_WIDTH),
    MAX_CHART_HEIGHT,
  );
  return (
    <Pressable {...actionProps} accessibilityRole="image" accessibilityLabel={block.name}>
      <Image
        source={{ uri: `data:image/png;base64,${data.pngBase64}` }}
        style={[styles.image, size]}
        accessibilityIgnoresInvertColors
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  image: { borderRadius: 12, overflow: "hidden" },
  loading: {
    width: 160,
    height: 100,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
});
