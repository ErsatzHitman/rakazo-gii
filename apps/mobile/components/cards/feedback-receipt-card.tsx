import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { NativeSymbol } from "../native/native-symbol";
import type { MessageActionProps } from "../thread/message-bubble";
import { cardSurface } from "./card-surface";

export function FeedbackReceiptCard({
  block,
  actionProps,
}: {
  block: Extract<MessageBlock, { kind: "feedback_receipt" }>;
  actionProps: MessageActionProps;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  return (
    <Pressable {...actionProps} style={[cardSurface(tokens), styles.card]}>
      <View style={styles.header}>
        <NativeSymbol
          ios="checkmark.circle.fill"
          android="checkmark-circle"
          size={18}
          color={tokens.success}
        />
        <Text style={{ ...typeScale.cardTitle, flex: 1, color: tokens.foreground }}>
          {block.reportKind === "bug" ? t`Bug report sent` : t`Feedback sent`}
        </Text>
      </View>
      <Text style={{ ...typeScale.secondary, color: tokens.foreground }}>{block.description}</Text>
      <Text selectable style={{ ...typeScale.footnote, color: tokens.faintForeground }}>
        {t`Receipt ${block.reportId}`}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
});
