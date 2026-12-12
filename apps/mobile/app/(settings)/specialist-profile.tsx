import { useLingui } from "@lingui/react/macro";
import { normalizeSpecialistName } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsInputRow } from "../../components/settings/settings-group";
import { ErrorState, LoadingState } from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { announceToScreenReader } from "../../lib/native/announce";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { formRead, queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { settingsPageContent, useSettingsKeyboard } from "../../lib/settings/settings-page-layout";

/** One specialist the Chief of Staff keeps: its name, description and instructions, and retiring it. */
export default function SpecialistProfileScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  // A different profile in the same screen starts from its own values, never the previous one's.
  return <ProfileEditor key={id ?? ""} id={id ?? ""} />;
}

type Draft = { name?: string; description?: string; instructions?: string };

function ProfileEditor({ id }: { id: string }) {
  const keyboard = useSettingsKeyboard();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const read = formRead(rpcQuery("specialistProfiles/get", { id }));
  const query = useQuery({ ...read, enabled: Boolean(id) }, queryClient);
  const profile = query.data ?? null;
  const [edited, setEdited] = useState<Draft>({});
  const draft = {
    name: edited.name ?? profile?.name ?? "",
    description: edited.description ?? profile?.description ?? "",
    instructions: edited.instructions ?? profile?.instructions ?? "",
  };
  const saveFailure = (failure: Error) => errorText(failure, t`Could not save specialist`);
  const staleList = [rpcQuery("specialistProfiles/list").queryKey];

  const save = useSave({
    // Only what changed is sent, so a Chief update to another field is not overwritten.
    save: (changes: Draft, send) => send("specialistProfiles/update", { id, ...changes }),
    onSaved: (saved) => {
      queryClient.setQueryData(read.queryKey, saved);
      setEdited({});
    },
    onFailed: (failure) => announceToScreenReader(saveFailure(failure)),
    stale: staleList,
  });
  const retire = useSave({
    save: (action: "retire" | "restore", send) =>
      action === "retire"
        ? send("specialistProfiles/retire", { id })
        : send("specialistProfiles/restore", { id }),
    onSaved: (saved) => queryClient.setQueryData(read.queryKey, saved),
    onFailed: (failure) => announceToScreenReader(saveFailure(failure)),
    stale: staleList,
  });
  const busy = save.pending || retire.pending;
  const error = save.error
    ? saveFailure(save.error)
    : retire.error
      ? saveFailure(retire.error)
      : query.error
        ? errorText(query.error, t`Could not load specialist`)
        : null;

  const changes: Draft = {};
  if (profile) {
    const name = normalizeSpecialistName(draft.name);
    const description = draft.description.trim();
    const instructions = draft.instructions.trim();
    if (name !== profile.name) changes.name = name;
    if (description !== profile.description) changes.description = description;
    if (instructions !== profile.instructions) changes.instructions = instructions;
  }
  const canSave =
    Object.keys(changes).length > 0 &&
    Boolean(draft.name.trim() && draft.description.trim() && draft.instructions.trim());

  useScreenHeader({
    title: profile?.name,
    action: profile?.canEdit
      ? {
          label: t`Save`,
          disabled: !canSave,
          busy,
          onPress: () => {
            retire.reset();
            save.run(changes);
          },
        }
      : null,
  });

  const editable = Boolean(profile?.canEdit) && !busy;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        {...keyboard}
      >
        {profile ? null : query.isFetching ? (
          <LoadingState />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void query.refetch()} inline />
        ) : null}
        {profile ? (
          <>
            <SettingsGroup label={t`Name`}>
              <SettingsInputRow
                accessibilityLabel={t`Name`}
                editable={editable}
                maxLength={80}
                onChangeText={(name) => setEdited((now) => ({ ...now, name }))}
                value={draft.name}
              />
            </SettingsGroup>
            <SettingsGroup label={t`Description`}>
              <SettingsInputRow
                accessibilityLabel={t`Description`}
                editable={editable}
                multiline
                scrollEnabled={false}
                maxLength={300}
                onChangeText={(description) => setEdited((now) => ({ ...now, description }))}
                value={draft.description}
              />
            </SettingsGroup>
            <SettingsGroup label={t`Instructions`}>
              <TextInput
                accessibilityLabel={t`Instructions`}
                editable={editable}
                multiline
                onChangeText={(instructions) => setEdited((now) => ({ ...now, instructions }))}
                placeholderTextColor={native.tertiaryLabel}
                cursorColor={mobileTokens().foreground}
                style={styles.editor}
                textAlignVertical="top"
                value={draft.instructions}
              />
            </SettingsGroup>
          </>
        ) : null}
        {profile && error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {profile?.canEdit ? (
          <NativeActionButton
            disabled={busy}
            fill={false}
            label={profile.retiredAt ? t`Restore` : t`Retire`}
            onPress={() => {
              save.reset();
              retire.run(profile.retiredAt ? "restore" : "retire");
            }}
            prominence={profile.retiredAt ? "secondary" : "destructive"}
            style={styles.retire}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    // Grows to the screen so the first load centres in it.
    content: { flexGrow: 1, ...settingsPageContent },
    editor: {
      minHeight: 240,
      color: native.label,
      paddingHorizontal: 16,
      paddingVertical: 14,
      ...typeScale.body,
    },
    error: {
      ...typeScale.secondary,
      color: mobileTokens().destructive,
      paddingHorizontal: 16,
    },
    retire: { alignSelf: "center" },
  });
}
