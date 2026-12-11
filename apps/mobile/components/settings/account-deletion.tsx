import { useLingui } from "@lingui/react/macro";
import type { AccountSecurity } from "@rakazo/contracts";
import { identityConfirmationProviders } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { promptAccountDeletion } from "../../lib/account/delete-account-prompt";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import {
  deleteAccount,
  fetchAccountSecurity,
  requestAccountDeletionCode,
} from "../../lib/auth/api-auth";
import { replaceWithSignIn } from "../../lib/auth/auth-routing";
import { forgetSignedIn } from "../../lib/auth/returning-user";
import { continueWithSso } from "../../lib/auth/sso";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

/**
 * Deleting the account: confirms it's the owner (password, a fresh SSO sign-in, or an emailed
 * code), deletes, and returns to sign-in. Render `dialog`; `error` is for the screen while the
 * dialog is closed.
 */
export function useAccountDeletion({
  onSecurity,
}: {
  onSecurity?: (security: AccountSecurity) => void;
} = {}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const sides = useSheetPadding();
  const [open, setOpen] = useState(false);
  const [security, setSecurityState] = useState<AccountSecurity | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [ssoReauthenticated, setSsoReauthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldFocused, setFieldFocused] = useState(false);
  const busy = useRef(false);
  const disabled =
    pending ||
    (security?.hasPassword ? !password : !ssoReauthenticated && (!codeSent || !password.trim()));

  function setSecurity(value: AccountSecurity) {
    setSecurityState(value);
    onSecurity?.(value);
  }

  async function run(action: () => Promise<void>) {
    // One operation at a time, even before the render that shows `pending`.
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  // Cancelling dismisses the dialog's error too, so it does not reappear behind it.
  function close() {
    if (pending) return;
    setOpen(false);
    setPassword("");
    setError(null);
  }

  async function request() {
    if (pending || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const value = await fetchAccountSecurity();
      setSecurity(value);
      if (!value.hasPassword) {
        setPassword("");
        setCodeSent(false);
        setSsoReauthenticated(value.freshOidcAuth);
        setOpen(true);
        return;
      }
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
      return;
    } finally {
      busy.current = false;
      setPending(false);
    }

    const prompted = promptAccountDeletion({
      title: t`Delete your account?`,
      message: t`This permanently deletes your account, bots, conversations, memories, files, and saved connections. This cannot be undone.`,
      cancelLabel: t`Cancel`,
      deleteLabel: t`Delete`,
      onSubmit: (value) => void submit(value, true),
    });
    if (!prompted) {
      setPassword("");
      setOpen(true);
    }
  }

  async function submit(value: string, hasPassword = security?.hasPassword === true) {
    if ((!value && !ssoReauthenticated) || pending || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      if (hasPassword) await deleteAccount(value);
      else {
        const current = await fetchAccountSecurity();
        // A password gained while the dialog was open turns the code field into a
        // password field; the code must not survive as its value.
        if (current.hasPassword !== security?.hasPassword) setPassword("");
        setSecurity(current);
        setSsoReauthenticated(current.freshOidcAuth);
        const token = codeSent ? value.trim() : undefined;
        // Nothing can be sent without a password, a fresh sign-in proof, or a code:
        // an expired proof says so; the switched field asks for the new password.
        if (current.hasPassword) return;
        if (!current.freshOidcAuth && !token) {
          setError(t`Sign in again`);
          return;
        }
        await deleteAccount(undefined, token);
      }
      setOpen(false);
      await forgetSignedIn();
      replaceWithSignIn("/sign-in");
    } catch (err) {
      setError(errorText(err, t`Could not delete account`));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const dialog = open ? (
    <Modal
      transparent={Platform.OS !== "ios"}
      animationType={Platform.OS === "ios" ? "slide" : "fade"}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "overFullScreen"}
      // A swipe goes through close(), so it is off while a deletion is in flight.
      allowSwipeDismissal={!pending}
      onRequestClose={close}
    >
      <View
        style={
          Platform.OS === "ios"
            ? styles.sheet
            : {
                ...styles.dialogOverlay,
                paddingLeft: DIALOG_MARGIN + sides.paddingLeft,
                paddingRight: DIALOG_MARGIN + sides.paddingRight,
              }
        }
      >
        {Platform.OS !== "ios" ? (
          <Pressable
            accessibilityLabel={t`Cancel`}
            style={StyleSheet.absoluteFill}
            onPress={close}
          />
        ) : null}
        <ScrollView
          // The sheet sits below the window top, so the scroll view measures the keyboard itself.
          automaticallyAdjustKeyboardInsets
          bounces={false}
          // Page sheets keep their actions clear of the home indicator.
          contentContainerStyle={
            Platform.OS === "ios"
              ? [styles.dialog, { paddingBottom: DIALOG_PADDING + insets.bottom }]
              : styles.dialog
          }
          keyboardShouldPersistTaps="handled"
          style={Platform.OS === "ios" ? styles.sheetScroll : styles.dialogScroll}
        >
          <Text accessibilityRole="header" style={styles.dialogTitle}>
            {t`Delete your account?`}
          </Text>
          <Text style={styles.dialogBody}>
            {t`This permanently deletes your account, bots, conversations, memories, files, and saved connections. This cannot be undone.`}
          </Text>
          {!security?.hasPassword ? (
            <>
              {(security ? identityConfirmationProviders(security) : []).map((provider) => (
                <NativeActionButton
                  key={provider.id}
                  label={t`Sign in again`}
                  disabled={pending}
                  onPress={() =>
                    void run(async () => {
                      setSsoReauthenticated(await continueWithSso("reauthenticate", provider.id));
                    })
                  }
                />
              ))}
              {security?.emailDeletion ? (
                <NativeActionButton
                  label={t`Send deletion code`}
                  disabled={pending}
                  onPress={() =>
                    void run(async () => {
                      await requestAccountDeletionCode();
                      setCodeSent(true);
                    })
                  }
                />
              ) : null}
            </>
          ) : null}
          {security?.hasPassword || codeSent ? (
            <TextInput
              accessibilityLabel={security?.hasPassword ? t`Current password` : t`Deletion code`}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              editable={!pending}
              onFocus={() => setFieldFocused(true)}
              onBlur={() => setFieldFocused(false)}
              onChangeText={(next) => {
                setPassword(next);
                setError(null);
              }}
              placeholder={security?.hasPassword ? t`Current password` : t`Deletion code`}
              placeholderTextColor={native.tertiaryLabel}
              secureTextEntry={security?.hasPassword}
              style={[styles.dialogInput, fieldFocused && styles.dialogInputFocused]}
              textContentType={security?.hasPassword ? "password" : "oneTimeCode"}
              value={password}
            />
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" style={styles.dialogError}>
              {error}
            </Text>
          ) : null}
          <View style={styles.dialogActions}>
            <NativeActionButton
              label={t`Cancel`}
              disabled={pending}
              onPress={close}
              prominence="secondary"
              style={styles.dialogAction}
            />
            <NativeActionButton
              label={t`Delete`}
              disabled={disabled}
              onPress={() => void submit(password)}
              prominence="destructive"
              fill={false}
              style={styles.dialogAction}
            />
          </View>
        </ScrollView>
      </View>
    </Modal>
  ) : null;

  return { request, run, pending, error: open ? null : error, dialog };
}

const DIALOG_PADDING = 24;
const DIALOG_MARGIN = 24;

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    sheet: {
      flex: 1,
      paddingTop: 12,
      backgroundColor: tokens.dialog,
    },
    sheetScroll: {
      flex: 1,
    },
    dialogOverlay: {
      flex: 1,
      justifyContent: "center",
      padding: DIALOG_MARGIN,
      backgroundColor: tokens.overlay,
    },
    dialogScroll: {
      ...shape.dialog,
      alignSelf: "center",
      width: "100%",
      maxWidth: 420,
      flexGrow: 0,
      flexShrink: 1,
      maxHeight: "100%",
      backgroundColor: tokens.dialog,
    },
    dialog: {
      padding: DIALOG_PADDING,
      gap: 14,
    },
    dialogTitle: {
      ...typeScale.headline,
      color: tokens.foreground,
    },
    dialogBody: {
      ...typeScale.secondary,
      color: tokens.mutedForeground,
    },
    dialogInput: {
      ...shape.field,
      // The ring's width is always held, so focusing never shifts the text.
      borderWidth: fieldFocusRing,
      borderColor: "transparent",
      backgroundColor: tokens.card,
      color: tokens.foreground,
      paddingHorizontal: 16,
      // No line height: Android draws a single-line field's text off centre with one.
      fontSize: typeScale.body.fontSize,
    },
    dialogInputFocused: {
      borderColor: tokens.foreground,
    },
    dialogError: {
      ...typeScale.secondary,
      color: tokens.destructive,
    },
    dialogActions: {
      flexDirection: "row",
      gap: 12,
      marginTop: 4,
    },
    dialogAction: { flex: 1, alignSelf: "stretch" },
  });
}
