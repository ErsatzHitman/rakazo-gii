import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { WorkspaceCreationForm } from "../components/navigation/workspace-creation-form";
import { errorText } from "../lib/api/user-error";
import { announceToScreenReader } from "../lib/native/announce";
import { useSave } from "../lib/query/query";
import { ACCOUNT_SETTINGS } from "../lib/query/settings-target";
import type { Organization } from "../lib/spaces/organizations";
import {
  refreshOrganizations,
  switchOrganization,
  useOrganizations,
} from "../lib/spaces/organizations";

export default function NewOrganization() {
  const { t } = useLingui();
  const router = useRouter();
  const organizations = useOrganizations().data;
  const [name, setName] = useState("");
  const creationError = (failure: Error) => errorText(failure, t`Something went wrong. Try again.`);
  const creation = useSave({
    // An organization belongs to the account, so opening it does not end the save that made it.
    target: ACCOUNT_SETTINGS,
    save: async (ask: { name: string; organizations: readonly Organization[] }, send) => {
      const created = await send("organizations/create", { name: ask.name });
      const target = {
        ...created,
        spaceIds: [created.defaultSpaceId],
        canManage: true,
        role: "owner" as const,
        memberCount: 1,
      };
      // It exists by now, so it is opened even when this sheet has been closed meanwhile.
      if (!(await switchOrganization(target, ask.organizations))) {
        void refreshOrganizations();
        Alert.alert(t`Could not switch spaces`, t`Try again.`);
        router.dismissAll();
        router.replace("/");
      }
    },
    // Create keeps focus after a failure, so VoiceOver and TalkBack are told as well as shown.
    onFailed: (failure) => announceToScreenReader(creationError(failure)),
    closesScreen: true,
  });
  const pending = creation.pending;
  const error = creation.error ? creationError(creation.error) : null;

  function create() {
    const trimmed = name.trim();
    if (trimmed) creation.run({ name: trimmed, organizations: organizations?.organizations ?? [] });
  }

  return (
    <WorkspaceCreationForm
      sheetTitle={t`Create organization`}
      action={t`Create`}
      name={name}
      onChange={setName}
      onSubmit={create}
      pending={pending}
      error={error}
    />
  );
}
