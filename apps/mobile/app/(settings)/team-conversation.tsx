import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type {
  AutomatedSenderPolicies,
  AutomatedSenderPolicyMode,
  ExternalConversation,
  ListedBot,
  RpcInput,
} from "@rakazo/contracts";
import type { ListenMode } from "@rakazo/core";
import {
  AUTOMATED_SENDER_MODES,
  ambientValue,
  listenMode,
  roomAutomatedSenders,
  senderPolicy,
  withRollupHours,
  withSenderMode,
} from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import {
  SettingsGroup,
  SettingsLabel,
  SettingsRow,
} from "../../components/settings/settings-group";
import { GrowingTextInput } from "../../components/ui/growing-text-input";
import { InlineInput } from "../../components/ui/inline-input";
import { MenuPickerMenu } from "../../components/ui/menu-picker";
import { EmptyState, ErrorState, LoadingState } from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { shape } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useMobileTokens, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { formRead, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { settingsPageContent, useSettingsKeyboard } from "../../lib/settings/settings-page-layout";

/** Reply mode, instructions, and automated-sender handling for one team chat room. */
export default function TeamConversationSettings() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  // Keyed by room, so another room never starts from this one's unsaved edits.
  return <RoomSettings key={conversationId} conversationId={conversationId} />;
}

function RoomSettings({ conversationId }: { conversationId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const spacesQuery = useScreenQuery(formRead(rpcQuery("spaces/list")));
  const botsQuery = useScreenQuery(formRead(rpcQuery("bots/list")));
  const room = spacesQuery.data?.current.externalConversations.find(
    (candidate) => candidate.id === conversationId,
  );
  const roomBot = botsQuery.data?.find((candidate) => candidate.id === room?.botId);
  // A copy read for the room shown before this one is not what Save may start from.
  const fresh = spacesQuery.isFetchedAfterMount && botsQuery.isFetchedAfterMount;
  const ready = fresh && room !== undefined && roomBot !== undefined;
  useScreenHeader({
    title: ready ? room.displayName || t`External conversation` : "",
    action: ready ? undefined : null,
  });

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/messaging");
  }

  // Removing the form also retires its draft and any pending save.
  if (ready) {
    return <RoomForm conversation={room} bot={roomBot} close={close} />;
  }
  const reads = [spacesQuery, botsQuery];
  const failedRead = reads.find((read) => read.isError && !read.isFetching);
  if (failedRead) {
    return (
      <ErrorState
        message={errorText(failedRead.error)}
        onRetry={() => {
          for (const read of reads) if (read.isError) void read.refetch();
        }}
      />
    );
  }
  if (!fresh || reads.some((read) => !read.isSuccess || read.isFetching)) return <LoadingState />;
  return (
    <EmptyState
      title={t`This conversation is unavailable`}
      action={{ label: t`Back`, onPress: close }}
    />
  );
}

function RoomForm({
  conversation,
  bot,
  close,
}: {
  conversation: ExternalConversation;
  bot: ListedBot;
  close: () => void;
}) {
  const { t } = useLingui();
  const keyboard = useSettingsKeyboard();
  const sideInsets = useSideInsets();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  // Each stays unset until edited, so what is shown and saved for the rest is what was read.
  const [modeEdit, setMode] = useState<ListenMode>();
  const [rulesEdit, setRules] = useState<string | null>();
  const [policiesEdit, setPolicies] = useState<AutomatedSenderPolicies>();
  // Typed hours stay a draft until saved, so Save works while the field still has focus.
  const [hoursDrafts, setHoursDrafts] = useState<Record<string, string>>({});
  const change = useSave({
    save: (policy: RpcInput<"externalConversations/updatePolicy">, send) =>
      send("externalConversations/updatePolicy", policy),
    onSaved: close,
    closesScreen: true,
    // Save sits in the header, so a failure needs to show where the person is looking.
    onFailed: (err) => Alert.alert(errorText(err, t`Could not save`)),
  });
  const mode = modeEdit ?? listenMode(conversation.teamChatAmbientEnabled);
  const rules = rulesEdit === undefined ? conversation.teamChatRules || null : rulesEdit;
  const policies = policiesEdit ?? conversation.automatedSenderPolicies;
  const senders = roomAutomatedSenders(policies, conversation.automatedSenders);
  const listening = ambientValue(mode) ?? bot.teamChatAmbientEnabled;
  const replyLabels: Record<Exclude<ListenMode, "inherit">, string> = {
    listen: t`Every message`,
    mentions: t`Mentions only`,
  };
  const replyLabel = replyLabels[listening ? "listen" : "mentions"];
  const senderModeLabels: Record<AutomatedSenderPolicyMode, string> = {
    ignore: t`Ignore`,
    rollup: t`Group updates`,
    action: t`Always act`,
    user: t`Treat like a person`,
  };

  function save() {
    change.run({
      externalConversationId: conversation.id,
      teamChatAmbientEnabled: ambientValue(mode),
      teamChatRules: rules,
      automatedSenderPolicies: senders.reduce(
        (current, sender) =>
          hoursDrafts[sender.id] !== undefined && current[sender.id]?.mode === "rollup"
            ? withRollupHours(current, sender, Number(hoursDrafts[sender.id]))
            : current,
        policies,
      ),
    });
  }

  useScreenHeader({ action: { label: t`Save`, busy: change.pending, onPress: save } });

  return (
    <ScrollView
      style={sideInsets}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      {...keyboard}
      keyboardDismissMode="on-drag"
    >
      <SettingsGroup>
        <MenuPickerMenu
          label={t`Replies to`}
          choices={[
            { key: "inherit", label: t`Same as ${ph({ bot: bot.name })}` },
            { key: "listen", label: replyLabels.listen },
            { key: "mentions", label: replyLabels.mentions },
          ]}
          value={mode}
          onChange={(next) => setMode(next as ListenMode)}
        >
          <View>
            <SettingsRow
              accessibilityLabel={t`Replies to`}
              accessibilityRole="button"
              accessible
              title={t`Replies to`}
              value={replyLabel}
              accessibilityValue={{ text: replyLabel }}
              fixedTrailing
              trailing={
                <NativeSymbol
                  android="chevron-expand"
                  color={native.tertiaryLabel}
                  ios="chevron.up.chevron.down"
                  size={13}
                />
              }
            />
          </View>
        </MenuPickerMenu>
      </SettingsGroup>
      <View>
        <View style={styles.labelRow}>
          <SettingsLabel>{t`Instructions for this room`}</SettingsLabel>
          {rules !== null ? (
            <NativeActionButton
              label={t`Reset`}
              prominence="quiet"
              variant="text"
              size="compact"
              fill={false}
              onPress={() => setRules(null)}
            />
          ) : null}
        </View>
        <GrowingTextInput
          label={t`Instructions for this room`}
          value={rules ?? ""}
          // An emptied field follows the bot again, as it shows.
          onChangeText={(text) => setRules(text || null)}
          maxLength={4000}
          placeholder={bot.teamChatRules || undefined}
          backgroundColor={native.groupedCell}
          fontSize={17}
        />
      </View>
      {senders.length ? (
        <SettingsGroup label={t`Automated senders`}>
          {senders.flatMap((sender) => {
            const policy = senderPolicy(policies, sender);
            const row = (
              <MenuPickerMenu
                key={sender.id}
                label={sender.name}
                choices={AUTOMATED_SENDER_MODES.map((value) => ({
                  key: value,
                  label: senderModeLabels[value],
                }))}
                value={policy.mode}
                onChange={(next) =>
                  setPolicies((current) =>
                    withSenderMode(current ?? policies, sender, next as AutomatedSenderPolicyMode),
                  )
                }
              >
                <View>
                  <SettingsRow
                    accessibilityLabel={sender.name}
                    accessibilityRole="button"
                    accessible
                    title={sender.name}
                    value={senderModeLabels[policy.mode]}
                    accessibilityValue={{ text: senderModeLabels[policy.mode] }}
                    fixedTrailing
                    trailing={
                      <NativeSymbol
                        android="chevron-expand"
                        color={native.tertiaryLabel}
                        ios="chevron.up.chevron.down"
                        size={13}
                      />
                    }
                  />
                </View>
              </MenuPickerMenu>
            );
            if (policy.mode !== "rollup") return [row];
            return [
              row,
              <SettingsRow
                key={`${sender.id}:rollup`}
                title={t`Every`}
                trailing={
                  <View style={styles.hours}>
                    <InlineInput
                      outlined
                      accessibilityLabel={t`${ph({ sender: sender.name })} rollup hours`}
                      keyboardType="number-pad"
                      value={hoursDrafts[sender.id] ?? String(policy.rollupHours ?? 6)}
                      onChangeText={(text) =>
                        setHoursDrafts((current) => ({ ...current, [sender.id]: text }))
                      }
                      style={[
                        styles.hoursInput,
                        { color: tokens.foreground, backgroundColor: tokens.glassFill },
                      ]}
                    />
                    <Text style={styles.hint}>{t`hours`}</Text>
                  </View>
                }
              />,
            ];
          })}
        </SettingsGroup>
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: settingsPageContent,
    labelRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 44,
      paddingEnd: 4,
    },
    hint: { ...typeScale.secondary, color: native.secondaryLabel },
    hours: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
    hoursInput: {
      ...shape.option,
      minWidth: 56,
      minHeight: 44,
      paddingVertical: 6,
      fontVariant: ["tabular-nums"],
      paddingHorizontal: 12,
      textAlign: "center",
      // No line height: Android draws a single-line field's text off centre with one.
      fontSize: typeScale.body.fontSize,
    },
  });
}
