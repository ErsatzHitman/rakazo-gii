import { useLingui } from "@lingui/react/macro";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Alert } from "react-native";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { WorkspaceCreationForm } from "../components/navigation/workspace-creation-form";
import { currentApiBase } from "../lib/api/api";
import { selectSpace } from "../lib/api/api-server";
import { currentSessionGeneration } from "../lib/api/session";
import { errorText } from "../lib/api/user-error";
import { hapticSuccess } from "../lib/native/haptics";
import { useSave } from "../lib/query/query";
import { ACCOUNT_SETTINGS } from "../lib/query/settings-target";
import { refreshOrganizations } from "../lib/spaces/organizations";

export default function NewSpace() {
  const { t } = useLingui();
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
      <WorkspaceCreationForm
        action={t`Create space`}
        placeholder={t`Customer support`}
        name={name}
        onChange={setName}
        onSubmit={create}
        pending={pending}
        error={error}
      />
    </>
  );
}
