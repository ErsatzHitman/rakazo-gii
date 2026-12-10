import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Alert, ScrollView, Text } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { FormField } from "../components/settings/form-field";
import { currentApiBase } from "../lib/api/api";
import { selectSpace } from "../lib/api/api-server";
import { currentSessionGeneration } from "../lib/api/session";
import { errorText } from "../lib/api/user-error";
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
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 24, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text
          style={{
            ...typeScale.label,
            color: tokens.mutedForeground,
            paddingStart: 16,
            marginBottom: 8,
          }}
        >
          {t`Name`}
        </Text>
        <FormField
          accessibilityLabel={t`Name`}
          autoFocus
          editable={!pending}
          value={name}
          maxLength={60}
          onChangeText={setName}
          onSubmitEditing={create}
          placeholder={t`Customer support`}
          returnKeyType="done"
        />
        {error ? (
          <Text
            accessibilityRole="alert"
            style={{
              ...typeScale.secondary,
              color: tokens.destructive,
              paddingHorizontal: 16,
              marginTop: 10,
            }}
          >
            {error}
          </Text>
        ) : null}
        <NativeActionButton
          busy={pending}
          disabled={!name.trim() || pending}
          label={t`Create space`}
          onPress={create}
          style={{ marginTop: 24 }}
        />
      </ScrollView>
    </>
  );
}
