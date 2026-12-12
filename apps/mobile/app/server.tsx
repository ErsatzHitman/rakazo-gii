import { useLingui } from "@lingui/react/macro";
import type { ModelHeaderRow } from "@rakazo/contracts";
import { serverHeadersFromRows } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useContext, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { HeaderRowsEditor } from "../components/integrations/header-rows-editor";
import { cancelHeaderOptions, trailingHeaderOptions } from "../components/native/sheet-header";
import { FormField } from "../components/settings/form-field";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { LongPressMenu } from "../components/ui/long-press-menu";
import { RowIcon } from "../components/ui/row-accessories";
import { currentApiBase } from "../lib/api/api";
import { resetApiBase, saveApiBase } from "../lib/api/api-server";
import {
  apiBaseWarning,
  defaultApiBase,
  displaySavedServer,
  normalizeApiBase,
  probeApiBase,
  usesCustomApiBase,
} from "../lib/api/endpoint";
import type { SavedServer } from "../lib/api/saved-servers";
import { removeSavedServer, savedServers } from "../lib/api/saved-servers";
import { serverHeaders } from "../lib/api/server-headers";
import { errorText } from "../lib/api/user-error";
import { shape } from "../lib/appearance/shape";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useSideInsets } from "../lib/layout/side-insets";
import { announceToScreenReader } from "../lib/native/announce";
import { useMobileTokens, useResolvedAppearance } from "../lib/native/native";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

export default function ServerScreen() {
  const call = useContext(CallKeyboardContext);
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const current = currentApiBase();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const adding = mode === "add";
  const [draft, setDraft] = useState(adding ? "" : current);
  const [headerRows, setHeaderRows] = useState<ModelHeaderRow[]>(() =>
    adding ? [] : Object.entries(serverHeaders(current)).map(([name, value]) => ({ name, value })),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(savedServers);
  const colorScheme = useResolvedAppearance();
  const active = useRef(true);
  const saving = useRef(false);
  const removing = useRef(new Set<string>());

  useEffect(() => {
    return () => {
      active.current = false;
    };
  }, []);

  function close() {
    if (!active.current) return;
    active.current = false;
    if (router.canGoBack()) router.back();
    else router.replace("/sign-in");
  }

  // Save keeps focus while the check runs, so each failure is spoken as well as shown.
  function fail(message: string) {
    setError(message);
    announceToScreenReader(message);
  }

  const parsedDraft = normalizeApiBase(draft);
  const warning = parsedDraft.ok ? apiBaseWarning(parsedDraft.url) : null;

  // A saved server brings the headers it was set up with; typing an address uses the rows.
  async function save(target?: SavedServer) {
    // A switch to a server whose removal is still running would list it again once it lands.
    if (saving.current || (target && removing.current.has(target.apiBase))) return;
    // Held across the confirmation, so a second submit cannot start a parallel switch.
    saving.current = true;
    try {
      setPending(true);
      setError(null);
      let headers: Record<string, string>;
      try {
        headers = target ? target.headers : serverHeadersFromRows(headerRows);
      } catch (headerError) {
        fail(errorText(headerError));
        return;
      }
      const probed = await probeApiBase(target ? target.apiBase : draft, fetch, headers);
      if (!active.current) return;
      if (!probed.ok) {
        fail(probed.error);
        return;
      }
      // Asked once the switch can happen. Only a different server clears the device; the same
      // address saves without a switch.
      if (probed.url !== current && !(await confirmUnsentSendLoss("server-switch"))) return;
      if (!active.current) return;
      const saved = await saveApiBase(probed.url, headers);
      if (!saved.ok) {
        fail(saved.error);
        return;
      }
      close();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function forget(apiBase: string) {
    // A switch in progress records its server when it lands, which would bring this one back.
    if (saving.current) return;
    if (removing.current.has(apiBase)) return;
    removing.current.add(apiBase);
    try {
      if (!(await removeSavedServer(apiBase))) {
        if (active.current) fail(t`Could not remove the server`);
        return;
      }
      if (active.current) {
        setError(null);
        setSaved(savedServers());
      }
    } finally {
      removing.current.delete(apiBase);
    }
  }

  async function restoreDefault() {
    if (saving.current) return;
    // Held across the confirmation, like save, so the two cannot run a switch in parallel.
    saving.current = true;
    try {
      if (usesCustomApiBase(current) && !(await confirmUnsentSendLoss("server-switch"))) return;
      setPending(true);
      setError(null);
      const saved = await resetApiBase();
      if (!active.current) return;
      if (!saved.ok) {
        fail(saved.error);
        return;
      }
      close();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  const recent = saved.filter((entry) => entry.apiBase !== current);
  const offersDefault = usesCustomApiBase(current) || draft.trim() !== current;

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: tokens.background }}>
      <Stack.Screen
        options={{
          title: t`Server`,
          ...cancelHeaderOptions(t`Cancel`, close),
          ...trailingHeaderOptions(pending ? t`Checking…` : t`Save`, () => void save(), pending),
        }}
      />
      <KeyboardAwareScrollView
        enabled={!call}
        bottomOffset={shape.row.minHeight}
        style={sideInsets}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.form}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
      >
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ ...typeScale.label, color: tokens.mutedForeground, marginBottom: 8 }}
        >
          {t`Server address`}
        </Text>
        <FormField
          testID="server-address"
          accessibilityLabel={t`Server address`}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          editable={!pending}
          keyboardType="url"
          onChangeText={(value) => {
            setDraft(value);
            setError(null);
          }}
          onSubmitEditing={() => void save()}
          placeholder={defaultApiBase()}
          returnKeyType="go"
          textContentType="URL"
          value={draft}
        />
        {warning ? (
          <Text style={[styles.note, { color: tokens.mutedForeground }]}>{warning}</Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={[styles.note, { color: tokens.destructive }]}>
            {error}
          </Text>
        ) : null}
        <HeaderRowsEditor
          rows={headerRows}
          onChange={(rows) => {
            setHeaderRows(rows);
            setError(null);
          }}
          disabled={pending}
        />
        {recent.length ? (
          <View style={styles.section}>
            <SettingsGroup label={t`Recent servers`}>
              {recent.map((entry) => (
                <LongPressMenu
                  key={entry.apiBase}
                  colorScheme={colorScheme}
                  title={displaySavedServer(entry.apiBase)}
                  actions={[
                    {
                      id: "remove",
                      image: "minus.circle",
                      title: t`Remove`,
                      attributes: { destructive: true },
                    },
                  ]}
                  onPressAction={() => void forget(entry.apiBase)}
                >
                  {(onLongPress) => (
                    <SettingsRow
                      accessibilityRole="button"
                      leading={<RowIcon ios="clock" android="time-outline" />}
                      title={displaySavedServer(entry.apiBase)}
                      disabled={pending}
                      dimmed={pending}
                      onPress={() => void save(entry)}
                      onLongPress={onLongPress}
                    />
                  )}
                </LongPressMenu>
              ))}
            </SettingsGroup>
          </View>
        ) : null}
        {offersDefault ? (
          <View style={styles.section}>
            <SettingsGroup>
              <SettingsRow
                key="default"
                accessibilityRole="button"
                leading={<RowIcon ios="arrow.counterclockwise" android="refresh-outline" />}
                title={t`Use default server`}
                disabled={pending}
                dimmed={pending}
                onPress={() => void restoreDefault()}
              />
            </SettingsGroup>
          </View>
        ) : null}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  form: {
    alignSelf: "center",
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    paddingHorizontal: shape.row.paddingHorizontal,
    paddingTop: 20,
    paddingBottom: 32,
  },
  note: { ...typeScale.secondary, marginTop: 8 },
  section: { marginTop: 28 },
});
