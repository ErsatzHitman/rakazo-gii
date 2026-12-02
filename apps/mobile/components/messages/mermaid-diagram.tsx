import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { chatMermaidConfig } from "@rakazo/chat-ui/mermaid";
import type { MermaidDiagramProps } from "@rakazo/chat-ui/native";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { currentApiBase, subscribeApiBase } from "../../lib/api/api";
import {
  DIAGRAM_TIMEOUT_MS,
  diagramBootScript,
  diagramDocument,
  diagramScriptUrl,
  diagramWebViewProps,
  parseDiagramMessage,
} from "../../lib/messages/mermaid-webview";
import { NativeSymbol } from "../native/native-symbol";
import { MermaidViewer } from "./mermaid-viewer";

type DiagramState =
  | { status: "drawing" }
  | { status: "drawn"; height: number }
  | { status: "failed" };

/**
 * Draws a chat diagram in a WebView. The code block stays on screen until the diagram reports
 * its height, and comes back for good if Mermaid cannot load or parse the source. A drawn diagram
 * can be opened full screen to pinch zoom it.
 */
export function MermaidDiagram({ source, palette, colorScheme, fallback }: MermaidDiagramProps) {
  const { t } = useLingui();
  const endpoint = useSyncExternalStore(subscribeApiBase, currentApiBase, currentApiBase);
  const scriptUrl = diagramScriptUrl(endpoint);
  const html = useMemo(() => diagramDocument(scriptUrl), [scriptUrl]);
  const boot = useMemo(
    () =>
      diagramBootScript(
        source,
        chatMermaidConfig(palette, colorScheme, { surface: palette.background }),
      ),
    [source, palette, colorScheme],
  );
  const page = `${html}\n${boot}`;
  const [state, setState] = useState<{ page: string; diagram: DiagramState }>({
    page,
    diagram: { status: "drawing" },
  });
  const diagram = state.page === page ? state.diagram : { status: "drawing" as const };
  const [expanded, setExpanded] = useState(false);

  useTimeout(
    () =>
      setState((current) =>
        current.page === page && current.diagram.status !== "drawing"
          ? current
          : { page, diagram: { status: "failed" } },
      ),
    DIAGRAM_TIMEOUT_MS,
    page,
  );

  if (diagram.status === "failed") return fallback;
  const drawn = diagram.status === "drawn";
  const fail = () => setState({ page, diagram: { status: "failed" } });

  return (
    <View style={styles.wrap}>
      {drawn ? null : fallback}
      <View
        style={
          drawn
            ? [styles.card, { backgroundColor: palette.background, borderColor: palette.border }]
            : styles.measuring
        }
        pointerEvents={drawn ? "auto" : "none"}
        accessible={drawn}
        accessibilityRole="image"
        accessibilityLabel={t`Diagram`}
      >
        <WebView
          key={page}
          {...diagramWebViewProps}
          source={{ html, baseUrl: "about:blank" }}
          injectedJavaScript={boot}
          onMessage={(event) => {
            const message = parseDiagramMessage(event.nativeEvent.data);
            if (!message) return;
            setState({
              page,
              diagram:
                message.type === "drawn"
                  ? { status: "drawn", height: message.height }
                  : { status: "failed" },
            });
          }}
          onError={fail}
          onHttpError={fail}
          // The library's container is `flex: 1` with no height, which a message laid out at an
          // exact size (Android) squeezes to nothing; the WebView fills it.
          containerStyle={[styles.webviewContainer, { height: drawn ? diagram.height : 1 }]}
          style={styles.webview}
          // Sideways only: the page is exactly as tall as the WebView.
          scrollEnabled
          nestedScrollEnabled
          bounces={false}
          showsVerticalScrollIndicator={false}
          overScrollMode="never"
        />
      </View>
      {drawn ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Expand diagram`}
          onPress={() => setExpanded(true)}
          hitSlop={6}
          style={({ pressed }) => [
            styles.expand,
            { backgroundColor: palette.background, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <NativeSymbol
            ios="arrow.up.left.and.arrow.down.right"
            android="expand-outline"
            size={13}
            color={palette.mutedForeground}
          />
        </Pressable>
      ) : null}
      {drawn && expanded ? (
        <MermaidViewer
          scriptUrl={scriptUrl}
          boot={boot}
          palette={palette}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%" },
  card: {
    width: "100%",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 8,
    overflow: "hidden",
  },
  // Laid out at full width but unseen, so the page measures the height it will be shown at.
  measuring: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
  },
  expand: {
    position: "absolute",
    top: 12,
    end: 12,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
  webviewContainer: { flex: 0 },
  webview: { backgroundColor: "transparent" },
});
