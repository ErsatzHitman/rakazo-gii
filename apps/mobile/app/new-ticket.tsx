import { useLingui } from "@lingui/react/macro";
import { TICKET_TITLE_MAX_LENGTH } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useSideInsets } from "../lib/layout/side-insets";
import { announceToScreenReader } from "../lib/native/announce";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

/** A new ticket on the Space's board, owned by its first bot as the web board's form starts. */
export default function NewTicketScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const [title, setTitle] = useState("");
  const bots = useScreenQuery(rpcQuery("bots/list"));
  const owner = bots.data?.[0];
  const listRead = rpcQuery("tickets/list", {});
  const creationError = (failure: Error) => errorText(failure, t`Could not create the ticket`);
  const creation = useSave({
    save: (input: { title: string; assigneeBotId: string }, send) => send("tickets/create", input),
    stale: [listRead.queryKey],
    onSaved: () => router.back(),
    onFailed: (failure) => announceToScreenReader(creationError(failure)),
    closesScreen: true,
  });
  const error = creation.error
    ? creationError(creation.error)
    : bots.error
      ? errorText(bots.error, t`Try again.`)
      : null;

  useScreenHeader({
    action: {
      label: t`Create`,
      disabled: !title.trim() || !owner,
      busy: creation.pending,
      onPress: () => {
        if (owner) creation.run({ title: title.trim(), assigneeBotId: owner.id });
      },
    },
  });

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <TextInput
          accessibilityLabel={t`Title`}
          autoFocus
          editable={!creation.pending}
          maxLength={TICKET_TITLE_MAX_LENGTH}
          onChangeText={setTitle}
          placeholder={t`Title`}
          placeholderTextColor={native.tertiaryLabel}
          returnKeyType="done"
          style={styles.input}
          value={title}
        />
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: {
      width: "100%",
      alignSelf: "center",
      maxWidth: FORM_COLUMN_WIDTH,
      padding: 16,
      gap: 14,
    },
    input: {
      borderRadius: 12,
      backgroundColor: native.fill,
      color: native.label,
      padding: 14,
      fontSize: 17,
    },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
