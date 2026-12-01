import { ChatMarkdown } from "@rakazo/chat-ui/native";
import type { ThreadMessage } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { specialistTranscriptTurns } from "../../lib/specialists/specialist-transcript";

/** What a specialist said and did in its own conversation, in order. */
export function SpecialistTranscript({ messages }: { messages: readonly ThreadMessage[] }) {
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const palette = mobileTokens();
  return (
    <View style={styles.turns}>
      {specialistTranscriptTurns(messages).map((turn) =>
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
