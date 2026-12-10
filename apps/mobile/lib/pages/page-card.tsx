import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/native";
import type { MessageBlock, PageDetail } from "@rakazo/contracts";
import { pageCardSuperseded } from "@rakazo/core";
import { pageSharingLabel } from "@rakazo/i18n/page-review";
import { useRouter } from "expo-router";
import { createContext, useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SandboxedHtmlPreview } from "../../components/media/sandboxed-html-preview";
import { currentApiBase } from "../api/api";
import { useMobileTokens, useResolvedAppearance } from "../native/native";
import { usePageCardDetail } from "./page-card-detail";
import { pageCardState, pageDocument, pageMessage, pagePreviewLayout } from "./pages";

type PageBlock = Extract<MessageBlock, { kind: "page" }>;

/** The thread's newest card for each page, from `newestPageCards`, as web reads it. */
export const NewestPageCards = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * The page's top, drawn live at desktop width and scaled into the card. A page or viewer that
 * could not load says so in its place; the card still opens the page, which can try again.
 */
function PagePreview({
  detail,
  failed,
  width,
}: {
  detail: PageDetail | null;
  failed: boolean;
  width: number;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const theme = useResolvedAppearance();
  const [document, setDocument] = useState<string | null>(null);
  const [documentFailed, setDocumentFailed] = useState(false);
  const [drawnDocument, setDrawnDocument] = useState<string | null>(null);
  useEffect(() => {
    if (!detail) return;
    let active = true;
    void pageDocument(
      currentApiBase(),
      { ...detail, pageId: detail.id },
      theme,
      t`This page couldn't be shown.`,
    )
      .then((html) => {
        if (!active) return;
        setDocument(html);
        setDocumentFailed(false);
      })
      .catch(() => {
        if (!active) return;
        setDocument(null);
        setDocumentFailed(true);
      });
    return () => {
      active = false;
    };
  }, [detail, theme, t]);
  // A newer version keeps the older preview while it builds, but never past a failure.
  if (failed || documentFailed) {
    return (
      <Text
        style={[styles.unavailable, { color: tokens.mutedForeground }]}
      >{t`This page couldn't load`}</Text>
    );
  }
  if (!document || width <= 0) return null;
  const layout = pagePreviewLayout(width);
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        height: drawnDocument === document ? layout.height : 1,
        overflow: "hidden",
        backgroundColor: tokens.card,
      }}
    >
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: layout.frameWidth,
          height: layout.frameHeight,
          transformOrigin: "0 0",
          transform: [{ scale: layout.scale }],
        }}
      >
        <SandboxedHtmlPreview
          html={document}
          background={tokens.card}
          scrollEnabled={false}
          onMessage={(data) => {
            const message = pageMessage(data);
            if (
              message &&
              typeof message === "object" &&
              "type" in message &&
              message.type === "rakazo-page:height" &&
              "height" in message &&
              typeof message.height === "number" &&
              message.height > 0
            )
              setDrawnDocument(document);
          }}
        />
      </View>
    </View>
  );
}

/** A page in the chat: its live top half and a footer naming it. Opens the latest version. */
export function PageCard({ block, messageId }: { block: PageBlock; messageId: string }) {
  const router = useRouter();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [width, setWidth] = useState(0);
  const detail = usePageCardDetail(block);
  const newest = useContext(NewestPageCards);
  const state = pageCardState(block, detail);
  const updatedBelow = state.status === "ready" && pageCardSuperseded(newest, messageId, block);
  const sharing = state.status === "ready" ? pageSharingLabel(state.detail.visibility) : undefined;
  const deleted = state.status === "deleted";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Open ${ph({ title: state.title })}`}
      testID="page-card"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      disabled={deleted}
      onPress={() => router.push({ pathname: "/page", params: { pageId: block.pageId } })}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: tokens.card,
          borderColor: tokens.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      {deleted ? null : (
        <PagePreview
          detail={state.status === "ready" ? state.detail : null}
          failed={state.status === "failed"}
          width={width}
        />
      )}
      <View style={styles.footer}>
        <PageIcon colors={tokens} />
        <View style={styles.footerText}>
          <Text style={[styles.title, { color: tokens.foreground }]}>{state.title}</Text>
          <Text style={[styles.kind, { color: tokens.mutedForeground }]}>
            {deleted ? t`Deleted` : updatedBelow ? t`Updated below` : (sharing ?? t`Page`)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  unavailable: { fontSize: 14, paddingTop: 12, paddingHorizontal: 14 },
  footer: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  footerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, lineHeight: 22 },
  kind: { fontSize: 15, lineHeight: 20, marginTop: 4 },
});
