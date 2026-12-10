import { useLingui } from "@lingui/react/macro";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Alert, ScrollView, Text } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { SettingsGroup, SettingsInputRow } from "../components/settings/settings-group";
import { currentApiBase } from "../lib/api/api";
import { selectSpace } from "../lib/api/api-server";
import { currentSessionGeneration } from "../lib/api/session";
import { errorText } from "../lib/api/user-error";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useSideInsets } from "../lib/layout/side-insets";
import { hapticSuccess } from "../lib/native/haptics";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { ACCOUNT_SETTINGS } from "../lib/query/settings-target";
import { refreshOrganizations } from "../lib/spaces/organizations";

export default function NewSpace() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const navigation = useNavigation();
  const [name, setName] = useState("");
  const creationError = (failure: Error) => errorText(failure, t`Could not create space`);
  const creation = useSave({
    // A new Space belongs to the account, so opening it does not end the save that made it.
    target: ACCOUNT_SETTINGS,
    save: async (ask: { name: string; askedIn: { generation: number; apiBase: string } }, send) => {
      const space = await send("spaces/create", { name: ask.name });
      if (
        navigation.isFocused() &&
        ask.askedIn.generation === currentSessionGeneration() &&
        ask.askedIn.apiBase === currentApiBase()
      )
        hapticSuccess();
      void refreshOrganizations();
      // The Space exists by now, so it is opened even when this sheet has been closed meanwhile.
      if (!(await selectSpace(space.id))) Alert.alert(t`Could not switch spaces`, t`Try again.`);
      router.dismissAll();
      router.replace("/");
    },
    // VoiceOver and TalkBack keep focus on the button, so the failure is spoken here as well.
    onFailed: (failure) => AccessibilityInfo.announceForAccessibility(creationError(failure)),
    closesScreen: true,
  });
  const pending = creation.pending;
  const error = creation.error ? creationError(creation.error) : null;

  function create() {
    const trimmed = name.trim();
    if (trimmed)
      creation.run({
        name: trimmed,
        askedIn: { generation: currentSessionGeneration(), apiBase: currentApiBase() },
      });
  }

  return (
    <>
      <Stack.Screen options={cancelHeaderOptions(t`Cancel`, () => router.back())} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={[{ flex: 1, backgroundColor: tokens.background }, sideInsets]}
        contentContainerStyle={{
          width: "100%",
          alignSelf: "center",
          maxWidth: FORM_COLUMN_WIDTH,
          padding: 20,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <SettingsGroup
          label={t`Name`}
          footer={t`Spaces keep work apart. Bots, chats, memory and computers never cross between them.`}
        >
          <SettingsInputRow
            accessibilityLabel={t`Name`}
            autoFocus
            value={name}
            maxLength={60}
            onChangeText={setName}
            onSubmitEditing={create}
            placeholder={t`Customer support`}
            returnKeyType="done"
          />
        </SettingsGroup>
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive, marginTop: 14 }}>
            {error}
          </Text>
        ) : null}
        <NativeActionButton
          disabled={!name.trim() || pending}
          label={pending ? t`Creating…` : t`Create space`}
          onPress={create}
          style={{ marginTop: 20 }}
        />
      </ScrollView>
    </>
  );
}
