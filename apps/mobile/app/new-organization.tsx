import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeActionButton } from "../components/native/native-action-button";
import { FormField } from "../components/settings/form-field";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { announceToScreenReader } from "../lib/native/announce";
import { native, useThemedStyles } from "../lib/native/native";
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
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
    <View style={[styles.content, { paddingBottom: Math.max(24, insets.bottom + 16) }]}>
      <Text accessibilityRole="header" style={styles.title}>
        {t`Create organization`}
      </Text>
      <View style={styles.field}>
        <FormField
          accessibilityLabel={t`Name`}
          autoFocus
          editable={!pending}
          maxLength={60}
          placeholder={t`Name`}
          value={name}
          onChangeText={setName}
          onSubmitEditing={create}
          returnKeyType="done"
        />
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </View>
      <NativeActionButton
        busy={pending}
        disabled={!name.trim() || pending}
        label={t`Create`}
        onPress={create}
      />
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { paddingHorizontal: 16, paddingTop: 28, gap: 24 },
    title: { ...typeScale.title, color: native.label, textAlign: "center" },
    field: { gap: 10 },
    error: { ...typeScale.secondary, color: mobileTokens().destructive, paddingHorizontal: 16 },
  });
}
