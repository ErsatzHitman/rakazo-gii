import { useLingui } from "@lingui/react/macro";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { useMemo } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { useSheetPadding } from "../../lib/layout/side-insets";
import {
  diagramDocument,
  diagramWebViewProps,
  parseDiagramMessage,
} from "../../lib/messages/mermaid-webview";
import { SheetBar, SheetBarClose } from "../native/sheet-bar";

/**
 * A drawn diagram full screen: the same page and policy as the one in the message, but zoomable,
 * so it can be pinched larger and scrolled both ways. The system sheet gesture and the back
 * button dismiss it.
 */
export function MermaidViewer({
  scriptUrl,
  boot,
  palette,
  onClose,
}: {
  scriptUrl: string;
  boot: string;
  palette: ColorTokens;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const sheetPadding = useSheetPadding();
  const html = useMemo(() => diagramDocument(scriptUrl, { zoomable: true }), [scriptUrl]);
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        accessibilityViewIsModal
        style={[styles.sheet, { backgroundColor: palette.background }, sheetPadding]}
      >
        <SheetBar leading={<SheetBarClose label={t`Close`} onPress={onClose} />} />
        <WebView
          key={boot}
          {...diagramWebViewProps}
          source={{ html, baseUrl: "about:blank" }}
          injectedJavaScript={boot}
          onMessage={(event) => {
            if (parseDiagramMessage(event.nativeEvent.data)?.type === "failed") onClose();
          }}
          onError={onClose}
          onHttpError={onClose}
          style={styles.webview}
          bounces={false}
          overScrollMode="never"
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  webview: { flex: 1, backgroundColor: "transparent" },
});
