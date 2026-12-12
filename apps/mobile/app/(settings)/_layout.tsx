import { useLingui } from "@lingui/react/macro";
import { Stack, useNavigation } from "expo-router";
import { useNavigationState } from "expo-router/react-navigation";
import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { floatingHeaderOptions, glassHeaderOptions } from "../../components/native/glass-title";
import { GlassBackButton, GlassCloseButton } from "../../components/native/sheet-header";
import { native, useMobileTokens } from "../../lib/native/native";
import { iosAtLeast } from "../../lib/native/native-controls";
import { registerSettingsSheet, settingsSheetCloser } from "../../lib/settings/settings-sheet";

/** Only the first page of the inner stack dismisses the sheet, including a cold deep link. */
function SettingsEntryAction({ routeKey, close }: { routeKey: string; close: () => void }) {
  const { t } = useLingui();
  const first = useNavigationState((state) => state.routes[0]?.key === routeKey);
  const options = useMemo(
    () =>
      iosAtLeast(26)
        ? {
            unstable_headerLeftItems: () => [
              {
                type: "button" as const,
                label: t`Dismiss`,
                icon: { type: "sfSymbol" as const, name: "xmark" as const },
                onPress: close,
              },
            ],
          }
        : {
            headerBackVisible: false,
            headerLeft: () =>
              Platform.OS === "ios" ? (
                <GlassCloseButton label={t`Dismiss`} onPress={close} />
              ) : (
                <GlassBackButton label={t`Back`} onPress={close} />
              ),
          },
    [close, t],
  );
  return first ? <Stack.Screen options={options} /> : null;
}

/** Settings pages share one stack, which the root layout presents as a sheet on iOS. */
export default function SettingsLayout() {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const sheet = useNavigation();
  const close = useMemo(() => settingsSheetCloser(sheet), [sheet]);

  useEffect(() => registerSettingsSheet(close), [close]);

  return (
    <Stack
      screenLayout={({ route, children }) => (
        <>
          <SettingsEntryAction routeKey={route.key} close={close} />
          {children}
        </>
      )}
      screenOptions={{
        headerStyle: { backgroundColor: tokens.background },
        ...floatingHeaderOptions(),
        headerTintColor: tokens.foreground,
        headerShadowVisible: false,
        headerBackButtonDisplayMode: "minimal",
        // Settings has no visible title, so iOS's long-press back menu would list it as a blank entry.
        headerBackButtonMenuEnabled: false,
        contentStyle: { backgroundColor: String(native.page) },
      }}
    >
      <Stack.Screen
        name="account"
        // The body has a large heading. Keep the route named before the first render.
        options={{
          ...glassHeaderOptions(t`Settings`),
          headerTitle: "",
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="general"
        options={{
          ...glassHeaderOptions(t`General`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="profile"
        options={{
          ...glassHeaderOptions(t`Account`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen name="ai-data-sharing" options={glassHeaderOptions(t`AI data sharing`)} />
      <Stack.Screen name="change-password" options={{ title: t`Change password` }} />
      <Stack.Screen name="language" options={glassHeaderOptions(t`Language`)} />
      <Stack.Screen name="app-icon" options={glassHeaderOptions(t`App icon`)} />
      <Stack.Screen name="model-picker" options={glassHeaderOptions(t`Model`)} />
      <Stack.Screen name="model-connection" options={glassHeaderOptions(t`Model`)} />
      <Stack.Screen name="model-settings" options={glassHeaderOptions(t`Model`)} />
      <Stack.Screen
        name="computers"
        options={{
          ...glassHeaderOptions(t`Computers`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen name="models" options={glassHeaderOptions(t`Models`)} />
      <Stack.Screen name="voice" options={glassHeaderOptions(t`Voice`)} />
      <Stack.Screen name="wallet" options={glassHeaderOptions(t`Wallet`)} />
      <Stack.Screen name="spending-limit" options={glassHeaderOptions(t`Spending limit`)} />
      <Stack.Screen
        name="approvals"
        options={{
          ...glassHeaderOptions(t`Approval rules`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="approval-rule-add"
        options={{
          ...glassHeaderOptions(t`Add rule`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="vault"
        options={{
          ...glassHeaderOptions(t`Vault`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="space"
        // Named after the Space it opened from.
        options={({ route }) => ({
          ...glassHeaderOptions((route.params as { name?: string } | undefined)?.name ?? t`Space`),
          contentStyle: { backgroundColor: native.groupedPage },
        })}
      />
      <Stack.Screen
        name="spaces"
        options={{
          ...glassHeaderOptions(t`Spaces`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="organization/index"
        options={{
          ...glassHeaderOptions(t`Organization`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="organization/members"
        options={{
          ...glassHeaderOptions(t`Members`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen
        name="organization/models"
        options={{
          ...glassHeaderOptions(t`Models`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen name="messaging" options={glassHeaderOptions(t`Messaging`)} />
      <Stack.Screen
        name="labs"
        options={{
          ...glassHeaderOptions(t`Labs`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen name="team-conversation" />
      <Stack.Screen name="integrations" options={glassHeaderOptions(t`Integrations`)} />
      <Stack.Screen name="skills" options={glassHeaderOptions(t`Skills`)} />
      {/* Titled by the screen once the skill loads. */}
      <Stack.Screen name="skill" options={glassHeaderOptions("")} />
      <Stack.Screen
        name="specialist-profiles"
        options={glassHeaderOptions(t`Specialist profiles`)}
      />
      {/* Titled by the screen once the specialist loads. */}
      <Stack.Screen name="specialist-profile" options={glassHeaderOptions("")} />
      <Stack.Screen
        name="memory"
        options={{
          ...glassHeaderOptions(t`Memory`),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      {/* Titled by the screen once the note loads. */}
      <Stack.Screen name="memory-note" options={glassHeaderOptions("")} />
      <Stack.Screen
        name="plugin"
        // Named after the plugin it opened.
        options={({ route }) =>
          glassHeaderOptions((route.params as { name?: string } | undefined)?.name ?? "")
        }
      />
      {/* Titled by the screen once the server loads. */}
      <Stack.Screen
        name="mcp-server"
        options={{
          ...glassHeaderOptions(""),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      {/* Titled by the screen once the source loads. */}
      <Stack.Screen
        name="tool-source"
        options={{
          ...glassHeaderOptions(""),
          contentStyle: { backgroundColor: native.groupedPage },
        }}
      />
      <Stack.Screen name="integration-setup" options={glassHeaderOptions(t`Server integrations`)} />
    </Stack>
  );
}
