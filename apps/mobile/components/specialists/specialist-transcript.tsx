import { ChatMarkdown } from "@rakazo/chat-ui/native";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import type { SpecialistTranscriptTurn } from "../../lib/specialists/specialist-transcript";

/** What a specialist said and did in its own conversation, in order. */
export function SpecialistTranscript({ turns }: { turns: readonly SpecialistTranscriptTurn[] }) {
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const palette = mobileTokens();
  return (
    <View style={styles.turns}>
      {turns.map((turn) =>
        turn.role === "user" ? (
          <Text key={turn.id} selectable style={styles.user}>
            {turn.text}
          </Text>
        ) : (
          <ChatMarkdown key={turn.id} palette={palette} colorScheme={colorScheme}>
            {turn.text}
          </ChatMarkdown>
        ),
      )}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    turns: { gap: 14 },
    user: { color: native.secondaryLabel, ...typeScale.secondary },
  });
}
