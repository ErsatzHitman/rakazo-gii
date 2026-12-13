import { useLingui } from "@lingui/react/macro";
import { TICKET_TITLE_MAX_LENGTH } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useContext, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormField } from "../components/settings/form-field";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { BoardRoute } from "../lib/board/board-route";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useSideInsets } from "../lib/layout/side-insets";
import { announceToScreenReader } from "../lib/native/announce";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

/** A new ticket on the Space's board, owned by its first bot as the web board's form starts. */
export default function NewTicketScreen() {
  return (
    <BoardRoute>
      <NewTicketForm />
    </BoardRoute>
  );
}

function NewTicketForm() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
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

  function create() {
    if (title.trim() && owner && !creation.pending)
      creation.run({ title: title.trim(), assigneeBotId: owner.id });
  }

  useScreenHeader({
    action: {
      label: t`Create`,
      disabled: !title.trim() || !owner,
      busy: creation.pending,
      onPress: create,
    },
  });

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
        keyboardShouldPersistTaps="handled"
      >
        <FormField
          accessibilityLabel={t`Title`}
          autoFocus
          editable={!creation.pending}
          maxLength={TICKET_TITLE_MAX_LENGTH}
          onChangeText={setTitle}
          onSubmitEditing={create}
          placeholder={t`Title`}
          returnKeyType="done"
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
      alignSelf: "center",
      width: "100%",
      maxWidth: FORM_COLUMN_WIDTH,
      padding: 16,
      gap: 8,
    },
    error: { ...typeScale.secondary, color: mobileTokens().destructive, paddingHorizontal: 16 },
  });
}
