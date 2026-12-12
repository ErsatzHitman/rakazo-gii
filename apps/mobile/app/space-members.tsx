import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { SpaceMember } from "@rakazo/contracts";
import { accountDisplay, spaceInvitee } from "@rakazo/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useContext, useMemo, useState } from "react";
import { Alert, Platform, ScrollView, Share, StyleSheet } from "react-native";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { InitialAvatar } from "../components/settings/initial-avatar";
import { RowMenu } from "../components/settings/row-menu";
import {
  SettingsGroup,
  SettingsInputRow,
  SettingsRow,
} from "../components/settings/settings-group";
import { LoadFailure } from "../components/ui/load-failure";
import { RowIcon } from "../components/ui/row-accessories";
import { ErrorState, SkeletonList } from "../components/ui/screen-state";
import { selectedSpaceId } from "../lib/api/api";
import { selectSpace } from "../lib/api/api-server";
import { errorText } from "../lib/api/user-error";
import { shape } from "../lib/appearance/shape";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../lib/native/native";
import { targetRpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { settingsTarget } from "../lib/query/settings-target";
import { useBackToSettings } from "../lib/settings/back-to-settings";

/** The menu actions that share a link or email one instead of adding someone from the organization. */
const LINK_ACTION = "link";
const EMAIL_ACTION = "email";

export default function SpaceMembersScreen() {
  useBackToSettings();
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const appearance = useResolvedAppearance();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  const { spaceId, name } = useLocalSearchParams<{ spaceId: string; name?: string }>();
  const target = useMemo(() => settingsTarget(spaceId), [spaceId]);
  const membersRead = targetRpcQuery(target, "spaces/members/list", { spaceId });
  const membersQuery = useScreenQuery(membersRead, { enabled: Boolean(spaceId) });
  const members = membersQuery.data ?? null;
  /** The address being invited; null while its field is hidden. */
  const [email, setEmail] = useState<string | null>(null);
  // A retry clears the failure until it answers.
  const error =
    membersQuery.error && !membersQuery.isFetching
      ? errorText(membersQuery.error, t`Could not load members`)
      : null;
  const change = useSave({
    target,
    save: async (
      ask:
        | { kind: "invite" | "cancel" }
        | { kind: "remove" | "add"; userId: string }
        | { kind: "email"; email: string },
      send,
    ) => {
      if (ask.kind === "email") {
        return send("spaces/invites/create", { spaceId, email: ask.email });
      }
      if (ask.kind === "remove") {
        await send("spaces/members/remove", { spaceId, userId: ask.userId });
      } else if (ask.kind === "add") {
        await send("spaces/members/add", { spaceId, userId: ask.userId });
      } else if (ask.kind === "cancel") {
        await send("spaces/invites/cancel", { spaceId });
      } else {
        return send("spaces/invites/create", { spaceId });
      }
    },
    stale: [membersRead.queryKey],
    // Shared once the link exists and the list is read again, so a failed share hides nothing.
    onSaved: async (link, ask) => {
      if (ask.kind === "email") setEmail(null);
      if (!link || link.emailed) return;
      // iOS shares a URL as a link; Android only takes text.
      await Share.share(Platform.OS === "ios" ? { url: link.url } : { message: link.url }).catch(
        (err: unknown) =>
          Alert.alert(t`Could not create invite link`, errorText(err, t`Try again.`)),
      );
    },
    onFailed: (err, ask) =>
      Alert.alert(
        ask.kind === "remove"
          ? t`Could not remove member`
          : ask.kind === "add"
            ? t`Could not add member`
            : ask.kind === "cancel"
              ? t`Could not cancel invites`
              : ask.kind === "email"
                ? t`Could not invite`
                : t`Could not create invite link`,
        errorText(err, t`Try again.`),
      ),
  });
  const leaving = useSave({
    target,
    save: async (_, send) => {
      const result = await send("spaces/members/leave", { spaceId });
      if (selectedSpaceId() === spaceId) await selectSpace(result.activeSpaceId);
      router.dismissAll();
      router.replace("/");
    },
    onFailed: (err) => Alert.alert(t`Could not leave space`, errorText(err, t`Try again.`)),
    closesScreen: true,
  });
  const pending = change.pending || leaving.pending;

  function confirmRemove(member: SpaceMember, label: string) {
    Alert.alert(t`Remove ${ph({ name: label })}?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Remove`,
        style: "destructive",
        onPress: () => {
          change.run({ kind: "remove", userId: member.userId });
        },
      },
    ]);
  }

  function confirmLeave() {
    Alert.alert(t`Leave ${ph({ name: name ?? members?.spaceName ?? "" })}?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Leave`, style: "destructive", onPress: () => leaving.run() },
    ]);
  }

  const canManage = members?.canManage === true;
  const addable = members?.addable ?? [];
  const invitee = members && email !== null ? spaceInvitee(members, email) : null;

  function inviteByEmail() {
    if (!invitee || email === null || pending) return;
    if (invitee.kind === "outside") {
      change.run({ kind: "email", email: email.trim() });
      return;
    }
    // Someone in the organization joins directly, and someone already here needs nothing.
    if (invitee.kind === "addable") change.run({ kind: "add", userId: invitee.userId });
    setEmail(null);
  }
  const inviteRow = (
    <SettingsRow
      key="invite"
      accessibilityLabel={t`Invite`}
      accessibilityState={{ disabled: pending }}
      title={t`Invite`}
      leading={<RowIcon ios="person.badge.plus" android="person-add-outline" />}
      disabled={pending}
      accessibilityRole="button"
    />
  );
  return (
    <>
      <Stack.Screen options={cancelHeaderOptions(t`Close`, () => router.back())} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={[styles.screen, sideInsets]}
        contentContainerStyle={styles.content}
      >
        {error ? (
          members ? (
            // A refresh that failed leaves the members on screen, so it stays a quiet line.
            <LoadFailure
              lastSyncedAt={membersQuery.dataUpdatedAt}
              message={error}
              onRetry={() => void membersQuery.refetch()}
            />
          ) : (
            <ErrorState inline message={error} onRetry={() => void membersQuery.refetch()} />
          )
        ) : null}
        {!members && !error ? <SkeletonList rows={4} leading detail /> : null}
        {members ? (
          <SettingsGroup
            label={members.spaceName}
            accessibilityLabel={t`Members`}
            leadingWidth={shape.tile.width}
          >
            {members.members.map((member) => {
              const display = accountDisplay(member, member.email);
              const row = (
                <SettingsRow
                  key={member.userId}
                  leading={<InitialAvatar round name={display.label} />}
                  title={display.label}
                  detail={display.label === member.email ? undefined : member.email}
                  value={
                    member.role === "owner" ? t`Owner` : member.guest ? t`External` : undefined
                  }
                  accessibilityActions={
                    canManage && member.role !== "owner"
                      ? [{ name: "remove", label: t`Remove` }]
                      : undefined
                  }
                  onAccessibilityAction={() => confirmRemove(member, display.label)}
                />
              );
              return canManage && member.role !== "owner" ? (
                <RowMenu
                  key={member.userId}
                  leading
                  shouldOpenOnLongPress
                  colorScheme={appearance}
                  actions={[
                    {
                      id: "remove",
                      title: t`Remove`,
                      image: "person.badge.minus",
                      attributes: { destructive: true },
                    },
                  ]}
                  onPressAction={() => confirmRemove(member, display.label)}
                >
                  {row}
                </RowMenu>
              ) : (
                row
              );
            })}
            {canManage && email === null ? (
              // People already in the organization come first; an email or a link is for anyone
              // else.
              <RowMenu
                key="invite"
                leading
                colorScheme={appearance}
                actions={[
                  ...addable.map((person) => ({
                    id: person.userId,
                    image: "person" as const,
                    title: accountDisplay(person, person.email).label,
                  })),
                  { id: EMAIL_ACTION, title: t`Invite by email`, image: "envelope" as const },
                  { id: LINK_ACTION, title: t`Share invite link`, image: "link" as const },
                ].map((action) => ({ ...action, attributes: { disabled: pending } }))}
                onPressAction={({ nativeEvent }) =>
                  nativeEvent.event === EMAIL_ACTION
                    ? setEmail("")
                    : nativeEvent.event === LINK_ACTION
                      ? change.run({ kind: "invite" })
                      : change.run({ kind: "add", userId: nativeEvent.event })
                }
              >
                {inviteRow}
              </RowMenu>
            ) : null}
          </SettingsGroup>
        ) : null}
        {canManage && email !== null ? (
          <SettingsGroup
            footer={
              invitee?.kind === "outside"
                ? t`Not in ${ph({ organization: members?.organizationName ?? "" })}. They'll only see this Space.`
                : undefined
            }
          >
            <SettingsInputRow
              key="email"
              accessibilityLabel={t`Email`}
              placeholder={t`Email`}
              autoFocus
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="send"
              editable={!pending}
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={inviteByEmail}
            />
            <SettingsRow
              key="send"
              title={t`Invite`}
              leading={<RowIcon ios="paperplane" android="send-outline" />}
              disabled={pending || !invitee}
              dimmed={!invitee}
              accessibilityRole="button"
              onPress={inviteByEmail}
            />
            <SettingsRow
              key="cancel"
              title={t`Cancel`}
              leading={<RowIcon ios="xmark" android="close" />}
              disabled={pending}
              onPress={() => setEmail(null)}
            />
          </SettingsGroup>
        ) : null}
        {canManage && members?.openInvites ? (
          <SettingsGroup>
            <SettingsRow
              key="cancel-invites"
              title={t`Cancel open invites`}
              destructive
              leading={<RowIcon destructive ios="xmark.circle" android="close-circle-outline" />}
              // A link still being created would outlive the cancel.
              disabled={pending}
              accessibilityRole="button"
              onPress={() => change.run({ kind: "cancel" })}
            />
          </SettingsGroup>
        ) : null}
        {members && !canManage ? (
          <SettingsGroup>
            <SettingsRow
              key="leave"
              title={t`Leave space`}
              leading={
                <RowIcon ios="rectangle.portrait.and.arrow.right" android="log-out-outline" />
              }
              disabled={pending}
              accessibilityRole="button"
              onPress={confirmLeave}
            />
          </SettingsGroup>
        ) : null}
      </ScrollView>
    </>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: {
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingTop: 16,
      paddingBottom: 32,
      gap: 20,
    },
  });
}
