import { ChatMarkdown } from "@rakazo/chat-ui/native";
import type { ThreadMessage } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { specialistTranscriptTurns } from "../../lib/specialists/specialist-transcript";

/**
 * What a specialist said and did in its own conversation, in order: what it was asked as a soft
 * bubble on the trailing side, its replies as prose on the canvas, as in a chat.
 */
export function SpecialistTranscript({
  messages,
  result,
}: {
  messages: readonly ThreadMessage[];
  result: string | null;
}) {
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const palette = mobileTokens();
  const turns = specialistTranscriptTurns(messages);
  if (!turns.length) return null;
  // The report already appears above. Keep the full exchange when it has other turns.
  if (turns.length === 1 && turns[0]?.role === "bot" && turns[0].text === result?.trim())
    return null;
  return (
    <View style={styles.turns}>
      {turns.map((turn) =>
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
    turns: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: native.separator,
      paddingTop: 24,
      gap: 16,
    },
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
