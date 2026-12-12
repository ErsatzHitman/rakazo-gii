import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { signInProviders } from "@rakazo/contracts";
import {
  credentialIssue,
  MAX_PASSWORD_LENGTH,
  PASSWORD_RULES,
  suggestEmailCorrection,
} from "@rakazo/core";
import { fontWeight, MAX_FONT_SCALE, typeScale } from "@rakazo/ui-tokens";
import { touchTarget } from "@rakazo/ui-tokens/layout";
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode, Ref } from "react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { TextInputInstance, TextInputProps } from "react-native";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { KeyboardAwareScrollView, useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { SettingsGroup } from "../components/settings/settings-group";
import { SocialSignInButtons } from "../components/settings/social-sign-in-buttons";
import { AppMark } from "../components/ui/app-mark";
import { LoadingState, Reveal } from "../components/ui/screen-state";
import { currentApiBase } from "../lib/api/api";
import { displayApiHost, usesCustomApiBase } from "../lib/api/endpoint";
import { loadSessionToken } from "../lib/api/session";
import { credentialIssueText, errorText } from "../lib/api/user-error";
import { fonts } from "../lib/appearance/fonts";
import { dimOnPress } from "../lib/appearance/press";
import { fieldFocusRing, shape } from "../lib/appearance/shape";
import type { PasswordResetCapabilities } from "../lib/auth/api-auth";
import {
  passwordResetCapabilities,
  requestPasswordReset,
  sendSignInCode,
  signIn,
  signInWithCode,
  signUp,
} from "../lib/auth/api-auth";
import type { AuthMode } from "../lib/auth/auth-routing";
import { initialAuthMode } from "../lib/auth/auth-routing";
import { passkeysAvailable, signInWithPasskey } from "../lib/auth/passkey";
import { continueWithSso } from "../lib/auth/sso";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { hasIncomingShare } from "../lib/composer/incoming-share";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useMobileTokens } from "../lib/native/native";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

const CODE_LENGTH = 6;

/** What the screen is showing below its title. */
type Step = "loading" | "failed" | "sent" | "code" | "choose" | "providers" | "form" | "none";

export default function SignIn() {
  const call = useContext(CallKeyboardContext);
  const { height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const { mode: requestedMode } = useLocalSearchParams<{ mode?: string | string[] }>();
  const [mode, setMode] = useState<AuthMode>(() => initialAuthMode(requestedMode));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [warnedEmail, setWarnedEmail] = useState<string | null>(null);
  const emailSuggestion = mode === "up" ? suggestEmailCorrection(email) : null;
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [apiBase, setApiBase] = useState(() => currentApiBase());
  const [reset, setReset] = useState<PasswordResetCapabilities | null>(null);
  const [capabilityError, setCapabilityError] = useState(false);
  const [capabilityAttempt, setCapabilityAttempt] = useState(0);
  const [resetSent, setResetSent] = useState(false);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [emailStep, setEmailStep] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  const emailField = useRef<TextInputInstance>(null);
  const passwordField = useRef<TextInputInstance>(null);

  useEffect(() => {
    setPasswordVisible(false);
  }, [mode, apiBase]);

  useEffect(() => {
    setEmailStep(false);
  }, [apiBase]);

  useFocusEffect(
    useCallback(() => {
      setApiBase(currentApiBase());
    }, []),
  );

  useEffect(() => {
    void loadSessionToken().then((token) => {
      setHasSession(Boolean(token));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    let active = true;
    setReset(null);
    setCapabilityError(false);
    // A code belongs to the server that sent it.
    setCodeSent(false);
    setCode("");
    void passwordResetCapabilities()
      .then((capabilities) => {
        if (!active) return;
        setReset(capabilities);
        if (capabilities.registrationOpen === false) {
          setMode((current) => (current === "up" ? "in" : current));
        }
      })
      .catch(() => {
        if (active) setCapabilityError(true);
      });
    return () => {
      active = false;
    };
  }, [apiBase, capabilityAttempt]);

  useEffect(() => {
    let active = true;
    setPasskeys(false);
    void passkeysAvailable(reset).then((available) => {
      if (active) setPasskeys(available);
    });
    return () => {
      active = false;
    };
  }, [reset]);

  useEffect(() => {
    if (resetSent || codeSent) AccessibilityInfo.announceForAccessibility(t`Check your email`);
  }, [resetSent, codeSent, t]);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: tokens.background }}>
        <LoadingState />
      </View>
    );
  }
  if (hasSession) return <Redirect href={hasIncomingShare() ? "/share" : "/"} />;

  const providers = reset ? signInProviders(reset) : [];
  const codeFlow = Boolean(reset?.passwordAuth && reset.emailCode && mode !== "forgot");
  // A blank password asks for an emailed code, so code-only accounts need no toggle.
  const usingCode = codeFlow && (codeSent || !password);
  const codeStep = codeFlow && codeSent;
  const chooser = Boolean(
    reset?.passwordAuth && providers.length > 0 && !emailStep && mode !== "forgot" && !codeStep,
  );
  const presented = Boolean(
    reset?.passwordAuth && providers.length > 0 && mode !== "forgot" && !codeStep && !resetSent,
  );
  const step: Step = resetSent
    ? "sent"
    : capabilityError
      ? "failed"
      : !reset
        ? "loading"
        : !reset.passwordAuth
          ? mode === "forgot"
            ? "none"
            : "providers"
          : codeStep
            ? "code"
            : chooser
              ? "choose"
              : "form";

  async function submit(enteredCode = code) {
    if (pending || !reset?.passwordAuth) return;
    const issue = credentialIssue({
      email,
      password: mode === "forgot" || usingCode ? undefined : password,
    });
    if (issue) {
      setError(credentialIssueText(issue));
      return;
    }
    if (emailSuggestion && warnedEmail !== email) {
      setWarnedEmail(email);
      setEmailBlurred(true);
      AccessibilityInfo.announceForAccessibility(
        t`Did you mean ${ph({ email: emailSuggestion })}?`,
      );
      return;
    }
    // An unfinished code would spend one of the code's three attempts.
    if (codeStep && enteredCode.length !== CODE_LENGTH) return;
    setPending(true);
    setError(null);
    try {
      if (mode === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          throw new Error(t`Password recovery is not configured for this server`);
        }
        await requestPasswordReset(email.trim(), reset.resetUrl);
        setResetSent(true);
        return;
      }
      if (usingCode && !codeSent) {
        const sentFrom = apiBase;
        await sendSignInCode(email.trim());
        if (currentApiBase() !== sentFrom) return;
        setCode("");
        setCodeSent(true);
        return;
      }
      // Everything past this point saves new credentials, which deletes the unsent
      // queue a server-rejected session kept; ask first, like a sign-out does.
      if (!(await confirmUnsentSendLoss("sign-in"))) return;
      if (usingCode) {
        const trimmedEmail = email.trim();
        await signInWithCode(
          trimmedEmail,
          enteredCode,
          // Only used when this creates the account.
          mode === "up" ? name.trim() || trimmedEmail.split("@")[0] || "User" : undefined,
        );
      } else if (mode === "up") {
        const trimmedEmail = email.trim();
        const result = await signUp(
          trimmedEmail,
          password,
          name.trim() || trimmedEmail.split("@")[0] || "User",
        );
        if (result.verificationRequired) {
          setResetSent(true);
          return;
        }
      } else {
        await signIn(email.trim(), password);
      }
      openApp();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      setPending(false);
    }
  }

  function openApp() {
    router.replace(hasIncomingShare() ? "/share" : "/");
  }

  function startProvider(providerId: string) {
    const provider = providers.find((item) => item.id === providerId);
    if (provider) void externalSignIn(() => continueWithSso("sign-in", provider.id));
  }

  async function externalSignIn(run: () => Promise<boolean>) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      // External sign-ins save credentials too, so the kept queue gets the same question;
      // pending is already set, so the wait for the queue check cannot double-open it.
      if (!(await confirmUnsentSendLoss("sign-in"))) return;
      if (await run()) openApp();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      setPending(false);
    }
  }

  function backToSignIn() {
    setMode("in");
    setResetSent(false);
    setCodeSent(false);
  }

  // One way back from every step past the first: a glass circle above the content.
  const back =
    step === "code"
      ? () => {
          setCodeSent(false);
          setCode("");
          setError(null);
        }
      : step === "form" && presented && emailStep
        ? () => {
            setError(null);
            setEmailStep(false);
          }
        : mode === "forgot" && step !== "sent"
          ? () => {
              setMode("in");
              setError(null);
            }
          : null;

  const title =
    resetSent || codeStep
      ? t`Check your email`
      : chooser
        ? t`Welcome to GII Atlas`
        : presented && mode === "in"
          ? t`Welcome back`
          : presented && mode === "up"
            ? t`Create your account`
            : mode === "in"
              ? t`Sign in to GII Atlas`
              : mode === "up"
                ? t`Sign up for GII Atlas`
                : t`Reset your password`;
  const checkEmail = step === "sent" || step === "code";
  const subtitle = checkEmail ? email.trim() : null;
  // Choosing a provider happens at the bottom, near the thumb; a form stays with its title.
  const anchored = step === "choose" || step === "providers";
  const custom = usesCustomApiBase(apiBase);
  const canReset = mode === "in" && reset?.passwordReset && reset.resetUrl;
  // The scroll view's keyboard spacer sits inside both safe-area insets.
  const compact = height - top - bottom - keyboardHeight < 560;

  function errorLine(centered: boolean) {
    if (!error) return null;
    return (
      <Text
        accessibilityRole="alert"
        style={{
          ...typeScale.secondary,
          color: tokens.destructive,
          textAlign: centered ? "center" : "left",
          marginTop: 12,
          paddingHorizontal: 4,
        }}
      >
        {error}
      </Text>
    );
  }

  const hero = (
    <View style={{ alignItems: "center" }}>
      {checkEmail ? (
        <View
          style={{
            ...shape.circleLarge,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: tokens.muted,
          }}
        >
          <NativeSymbol
            ios="envelope"
            android="mail-outline"
            size={28}
            weight="regular"
            color={tokens.mutedForeground}
          />
        </View>
      ) : (
        <AppMark size={compact ? shape.circle.width : shape.circleLarge.width} />
      )}
      <Text
        accessibilityRole="header"
        style={{
          ...(compact ? typeScale.title : typeScale.display),
          fontFamily: fonts.title,
          fontWeight: "600",
          color: tokens.foreground,
          textAlign: "center",
          marginTop: compact ? 8 : 16,
        }}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          style={{
            ...typeScale.secondary,
            color: tokens.mutedForeground,
            textAlign: "center",
            marginTop: 8,
          }}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );

  let body: ReactNode = null;
  if (step === "loading") {
    body = <LoadingState inline />;
  } else if (step === "failed") {
    body = (
      <View accessibilityRole="alert" style={{ alignItems: "center", gap: 16 }}>
        <Text
          style={{ ...typeScale.secondary, color: tokens.mutedForeground, textAlign: "center" }}
        >
          {t`Could not load sign-in options`}
        </Text>
        <NativeActionButton
          label={t`Retry`}
          fill={false}
          onPress={() => setCapabilityAttempt((value) => value + 1)}
          style={{ alignSelf: "center" }}
        />
      </View>
    );
  } else if (step === "sent") {
    body = (
      <NativeActionButton
        label={t`Back to sign in`}
        prominence="secondary"
        fill={false}
        onPress={backToSignIn}
        style={{ alignSelf: "center" }}
      />
    );
  } else if (step === "providers" || step === "choose") {
    body = (
      <>
        <SocialSignInButtons
          providers={providers}
          disabled={pending}
          onEmail={
            step === "choose"
              ? () => {
                  setError(null);
                  setEmailStep(true);
                }
              : undefined
          }
          onPasskey={
            step === "choose" && passkeys ? () => void externalSignIn(signInWithPasskey) : undefined
          }
          onPress={startProvider}
        />
        {errorLine(true)}
      </>
    );
  } else if (step === "code") {
    body = (
      <>
        <AuthField
          label={t`Code`}
          autoComplete="one-time-code"
          autoFocus
          keyboardType="number-pad"
          maxLength={CODE_LENGTH}
          textContentType="oneTimeCode"
          code
          value={code}
          onChangeText={(value) => {
            const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
            setCode(digits);
            // iOS offers the code from Mail; a complete code signs in at once.
            if (digits.length === CODE_LENGTH) void submit(digits);
          }}
          onSubmitEditing={() => void submit()}
        />
        {errorLine(false)}
        <NativeActionButton
          disabled={code.length < CODE_LENGTH}
          busy={pending}
          label={t`Continue`}
          onPress={() => void submit()}
          style={{ marginTop: 20 }}
        />
      </>
    );
  } else if (step === "form") {
    body = (
      <>
        <SettingsGroup>
          {mode === "up" ? (
            <AuthField
              autoComplete="name"
              label={t`Name`}
              returnKeyType="next"
              submitBehavior="submit"
              value={name}
              onChangeText={setName}
              onSubmitEditing={() => emailField.current?.focus()}
            />
          ) : null}
          <AuthField
            ref={emailField}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            label={t`Email`}
            returnKeyType={mode === "forgot" ? "send" : "next"}
            submitBehavior={mode === "forgot" ? "blurAndSubmit" : "submit"}
            value={email}
            onChangeText={(value) => {
              setEmail(value);
              setEmailBlurred(false);
              setError(null);
            }}
            onBlur={() => setEmailBlurred(true)}
            onSubmitEditing={() =>
              mode === "forgot" ? void submit() : passwordField.current?.focus()
            }
          />
          {emailSuggestion && emailBlurred ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setEmail(emailSuggestion)}
              style={dimOnPress({
                justifyContent: "center",
                minHeight: touchTarget,
                paddingHorizontal: shape.row.paddingHorizontal,
              })}
            >
              <Text style={{ ...typeScale.secondary, color: tokens.warning }}>
                {t`Did you mean ${ph({ email: emailSuggestion })}?`}
              </Text>
            </Pressable>
          ) : null}
          {mode !== "forgot" ? (
            <AuthField
              ref={passwordField}
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              textContentType={mode === "in" ? "password" : "newPassword"}
              passwordRules={mode === "in" ? undefined : PASSWORD_RULES}
              maxLength={MAX_PASSWORD_LENGTH}
              label={t`Password`}
              returnKeyType="go"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!passwordVisible}
              value={password}
              onChangeText={(value) => {
                setPassword(value);
                setError(null);
              }}
              onSubmitEditing={() => void submit()}
              trailing={
                <NativeActionButton
                  accessibilityLabel={passwordVisible ? t`Hide password` : t`Show password`}
                  icon={{
                    ios: passwordVisible ? "eye.slash" : "eye",
                    android: passwordVisible ? "eye-off-outline" : "eye-outline",
                  }}
                  prominence="quiet"
                  onPress={() => setPasswordVisible((visible) => !visible)}
                  style={{
                    alignSelf: "center",
                    minWidth: touchTarget,
                    minHeight: touchTarget,
                    marginEnd: 4,
                  }}
                />
              }
            />
          ) : null}
        </SettingsGroup>
        {canReset ? (
          <NativeActionButton
            label={t`Forgot password?`}
            prominence="quiet"
            variant="text"
            onPress={() => {
              setMode("forgot");
              setError(null);
            }}
            style={{
              alignSelf: "flex-end",
              minHeight: touchTarget,
              marginEnd: 4,
              maxWidth: "100%",
            }}
          />
        ) : null}
        {errorLine(false)}
        <NativeActionButton
          busy={pending}
          label={
            usingCode
              ? t`Continue`
              : mode === "in"
                ? t`Sign in`
                : mode === "up"
                  ? t`Sign up`
                  : t`Send reset link`
          }
          onPress={() => void submit()}
          style={{ marginTop: canReset ? 8 : 20 }}
        />
        {passkeys && mode === "in" && !presented ? (
          <NativeActionButton
            label={t`Sign in with passkey`}
            icon={{ ios: "key", android: "key-outline" }}
            prominence="secondary"
            fill
            disabled={pending}
            onPress={() => void externalSignIn(signInWithPasskey)}
            style={{ marginTop: 12 }}
          />
        ) : null}
        {mode !== "forgot" && (mode === "up" || reset?.registrationOpen !== false) ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "center",
              alignItems: "center",
              columnGap: 5,
              marginTop: 12,
            }}
          >
            <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
              {mode === "in" ? t`Don’t have an account?` : t`Already have an account?`}
            </Text>
            <NativeActionButton
              label={mode === "in" ? t`Sign up` : t`Sign in`}
              prominence="quiet"
              variant="text"
              onPress={() => {
                setMode((current) => (current === "in" ? "up" : "in"));
                setError(null);
              }}
              style={{ minHeight: touchTarget, minWidth: touchTarget, maxWidth: "100%" }}
            />
          </View>
        ) : null}
      </>
    );
  }

  // Each step arrives with a short rise; switching between signing in and signing up does not.
  const revealKey = step === "form" && mode === "forgot" ? "forgot" : step;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAwareScrollView
        enabled={!call}
        mode="layout"
        // Keep room for submission when the final field is focused, including recovery if offered.
        bottomOffset={Math.min(
          height / 4,
          shape.button.minHeight + (canReset ? touchTarget : 0) + 28,
        )}
        style={{ width: "100%", maxWidth: FORM_COLUMN_WIDTH, alignSelf: "center" }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: shape.row.paddingHorizontal,
          paddingBottom: 8,
        }}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
      >
        {back ? (
          <View style={{ alignSelf: "flex-start", paddingTop: 4 }}>
            <GlassIconButton
              accessibilityLabel={t`Back`}
              ios="chevron.backward"
              android="chevron-back"
              disabled={step === "code" && pending}
              onPress={back}
            />
          </View>
        ) : null}
        <View style={{ flexGrow: 1, justifyContent: "center", paddingVertical: compact ? 12 : 24 }}>
          <Reveal key={revealKey}>
            {hero}
            {anchored || !body ? null : (
              <View style={{ marginTop: compact ? 20 : 32 }}>{body}</View>
            )}
          </Reveal>
        </View>
        {anchored ? (
          <Reveal key={`${revealKey}-actions`} style={{ marginBottom: 12 }}>
            {body}
          </Reveal>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            custom
              ? t`Custom server ${ph({ host: displayApiHost(apiBase) })}`
              : t`Use a custom server`
          }
          onPress={() => router.push("/server")}
          style={dimOnPress({
            alignSelf: "center",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            minHeight: touchTarget,
            maxWidth: "100%",
            gap: 8,
            paddingHorizontal: 12,
          })}
        >
          <NativeSymbol
            ios="server.rack"
            android="server-outline"
            size={16}
            color={tokens.mutedForeground}
          />
          <View style={{ flexShrink: 1 }}>
            <Text style={{ ...typeScale.label, color: tokens.mutedForeground }}>
              {custom ? t`Custom server` : t`Use a custom server`}
            </Text>
            {custom ? (
              <Text style={{ ...typeScale.secondary, color: tokens.foreground }}>
                {displayApiHost(apiBase)}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

/** The hint becomes a caption while editing so the value stays identified without changing row height. */
function AuthField({
  ref,
  label,
  trailing,
  code,
  onFocus,
  onBlur,
  ...props
}: Omit<TextInputProps, "style" | "placeholder"> & {
  ref?: Ref<TextInputInstance>;
  label: string;
  trailing?: ReactNode;
  code?: boolean;
}) {
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  const { fontScale } = useWindowDimensions();
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  const caption = !code && (focused || Boolean(props.value));
  const inset = code ? 0 : 4;
  const textInset = shape.row.paddingHorizontal - inset - fieldFocusRing;
  return (
    <View
      style={{
        ...shape.field,
        margin: inset,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: code ? tokens.card : focused ? tokens.glassFill : "transparent",
        borderWidth: fieldFocusRing,
        borderColor: focused ? tokens.ring : tokens.input,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        {caption ? (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ position: "absolute", top: 5, start: textInset, end: textInset }}
          >
            <Text numberOfLines={1} style={{ ...typeScale.label, color: tokens.mutedForeground }}>
              {label}
            </Text>
          </View>
        ) : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholder={caption ? undefined : label}
          placeholderTextColor={tokens.mutedForeground}
          cursorColor={tokens.foreground}
          {...props}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={{
            minHeight: code
              ? shape.field.minHeight
              : 12 + (typeScale.label.lineHeight + typeScale.body.lineHeight) * scale,
            paddingHorizontal: textInset,
            paddingTop: caption ? typeScale.label.lineHeight * scale : 0,
            paddingBottom: 0,
            color: tokens.foreground,
            fontSize: code ? typeScale.title.fontSize : typeScale.body.fontSize,
            fontWeight: code && props.value ? fontWeight.semibold : undefined,
            letterSpacing: code && props.value ? 8 : undefined,
            textAlign: code ? "center" : undefined,
          }}
        />
      </View>
      {trailing}
    </View>
  );
}
