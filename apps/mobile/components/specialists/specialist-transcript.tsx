import { ChatMarkdown } from "@rakazo/chat-ui/native";
import type { ThreadMessage } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { specialistTranscriptTurns } from "../../lib/specialists/specialist-transcript";

/**
 * What a specialist said and did in its own conversation, in order: what it was asked as a soft
 * bubble on the trailing side, its replies as prose on the canvas, as in a chat.
 */
export function SpecialistTranscript({ messages }: { messages: readonly ThreadMessage[] }) {
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const palette = mobileTokens();
  return (
    <View style={styles.turns}>
      {specialistTranscriptTurns(messages).map((turn) =>
        turn.role === "user" ? (
          <View key={turn.id} style={styles.bubble}>
            <Text selectable style={styles.user}>
              {turn.text}
            </Text>
          </View>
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
  const tokens = mobileTokens();
  return StyleSheet.create({
    turns: { gap: 16 },
    bubble: {
      ...shape.bubble,
      alignSelf: "flex-end",
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: tokens.chatUser,
    },
    user: { color: tokens.chatUserForeground, ...typeScale.body },
  });
}
