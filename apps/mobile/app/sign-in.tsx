import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { signInProviders } from "@rakazo/contracts";
import {
  credentialIssue,
  MAX_PASSWORD_LENGTH,
  PASSWORD_RULES,
  suggestEmailCorrection,
} from "@rakazo/core";
import { fetchFresh } from "@rakazo/core/query";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode, Ref } from "react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { TextInputInstance, TextInputProps } from "react-native";
import {
  AccessibilityInfo,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { SocialSignInButtons } from "../components/settings/social-sign-in-buttons";
import { AppMark } from "../components/ui/app-mark";
import { LoadingState, Reveal } from "../components/ui/screen-state";
import { currentApiBase } from "../lib/api/api";
import { displayApiHost, usesCustomApiBase } from "../lib/api/endpoint";
import { loadSessionToken } from "../lib/api/session";
import { credentialIssueText, errorText } from "../lib/api/user-error";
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
import { queryClient, rpcQuery } from "../lib/query/query";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

const CODE_LENGTH = 6;

/** What the screen is showing below its title. */
type Step = "loading" | "failed" | "sent" | "code" | "choose" | "providers" | "form" | "none";

export default function SignIn() {
  const call = useContext(CallKeyboardContext);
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
      await openApp();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      setPending(false);
    }
  }

  // Any sign-in can create the account (a code, SSO), so ask the server rather than the form.
  async function openApp() {
    if (hasIncomingShare()) return router.replace("/share");
    const me = await fetchFresh(queryClient, rpcQuery("me")).catch(() => null);
    router.replace(me?.needsSignupSurvey ? "/signup-survey" : "/");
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
      if (await run()) await openApp();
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
        ? t`Welcome to Rakazo`
        : presented && mode === "in"
          ? t`Welcome back`
          : presented && mode === "up"
            ? t`Create your account`
            : mode === "in"
              ? t`Sign in to Rakazo`
              : mode === "up"
                ? t`Sign up for Rakazo`
                : t`Reset your password`;
  const checkEmail = step === "sent" || step === "code";
  // The address the email went to says where to look; the tagline greets a first visit.
  const subtitle = checkEmail
    ? email.trim() || null
    : chooser
      ? t`Persistent AI teammates that do real work`
      : null;
  // Choosing a provider happens at the bottom, near the thumb; a form stays with its title.
  const anchored = step === "choose" || step === "providers";
  const custom = usesCustomApiBase(apiBase);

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
        <AppMark size={72} />
      )}
      <Text
        accessibilityRole="header"
        style={{
          ...typeScale.display,
          color: tokens.foreground,
          textAlign: "center",
          marginTop: 24,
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
          accessibilityLabel={t`Code`}
          autoComplete="one-time-code"
          autoFocus
          keyboardType="number-pad"
          maxLength={CODE_LENGTH}
          placeholder={t`Code`}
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
        <View style={{ gap: 12 }}>
          {mode === "up" ? (
            <AuthField
              autoComplete="name"
              placeholder={t`Name`}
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
            placeholder={t`Email`}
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
        </View>
        {emailSuggestion && emailBlurred ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setEmail(emailSuggestion)}
            style={dimOnPress({ alignSelf: "flex-start", marginTop: 8, paddingHorizontal: 4 })}
          >
            <Text style={{ ...typeScale.secondary, color: tokens.warning }}>
              {t`Did you mean ${ph({ email: emailSuggestion })}?`}
            </Text>
          </Pressable>
        ) : null}
        {mode !== "forgot" ? (
          <View style={{ marginTop: 12 }}>
            <AuthField
              ref={passwordField}
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              textContentType={mode === "in" ? "password" : "newPassword"}
              passwordRules={mode === "in" ? undefined : PASSWORD_RULES}
              maxLength={MAX_PASSWORD_LENGTH}
              placeholder={t`Password`}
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
                  style={{ alignSelf: "center", minWidth: 44, minHeight: 44, marginRight: 4 }}
                />
              }
            />
          </View>
        ) : null}
        {mode === "in" && reset?.passwordReset && reset.resetUrl ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              setMode("forgot");
              setError(null);
            }}
            style={dimOnPress({ alignSelf: "flex-end", marginTop: 12, paddingHorizontal: 4 })}
          >
            <Text
              style={{
                ...typeScale.secondary,
                fontWeight: fontWeight.medium,
                color: tokens.mutedForeground,
              }}
            >
              {t`Forgot password?`}
            </Text>
          </Pressable>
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
          style={{ marginTop: 20 }}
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
              marginTop: 28,
            }}
          >
            <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
              {mode === "in" ? t`Don’t have an account?` : t`Already have an account?`}
            </Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                setMode((current) => (current === "in" ? "up" : "in"));
                setError(null);
              }}
              style={dimOnPress()}
            >
              <Text
                style={{
                  ...typeScale.secondary,
                  fontWeight: fontWeight.semibold,
                  color: tokens.foreground,
                }}
              >
                {mode === "in" ? t`Sign up` : t`Sign in`}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </>
    );
  }

  // Each step arrives with a short rise; switching between signing in and signing up does not.
  const revealKey = step === "form" && mode === "forgot" ? "forgot" : step;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        enabled={!call}
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={{ flex: 1 }}>
            <View
              style={{
                width: "100%",
                maxWidth: FORM_COLUMN_WIDTH,
                alignSelf: "center",
                minHeight: 52,
                justifyContent: "center",
                paddingHorizontal: 16,
                paddingTop: 4,
              }}
            >
              {back ? (
                <GlassIconButton
                  accessibilityLabel={t`Back`}
                  ios="chevron.backward"
                  android="chevron-back"
                  disabled={step === "code" && pending}
                  onPress={back}
                />
              ) : null}
            </View>
            <ScrollView
              contentContainerStyle={{
                flexGrow: 1,
                width: "100%",
                maxWidth: FORM_COLUMN_WIDTH,
                alignSelf: "center",
                paddingHorizontal: 24,
                paddingBottom: 16,
              }}
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
            >
              <View style={{ flex: 1, justifyContent: "center", paddingVertical: 24 }}>
                <Reveal key={revealKey}>
                  {hero}
                  {anchored || !body ? null : <View style={{ marginTop: 32 }}>{body}</View>}
                </Reveal>
              </View>
              {anchored ? (
                <Reveal key={`${revealKey}-actions`} style={{ paddingTop: 16 }}>
                  {body}
                </Reveal>
              ) : null}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                custom
                  ? t`Custom server ${ph({ host: displayApiHost(apiBase) })}`
                  : t`Use a custom server`
              }
              hitSlop={8}
              onPress={() => router.push("/server")}
              style={dimOnPress({
                alignSelf: "center",
                alignItems: "center",
                justifyContent: "center",
                minHeight: 44,
                paddingHorizontal: 24,
                marginBottom: 8,
              })}
            >
              {custom ? (
                <>
                  <Text style={{ ...typeScale.footnote, color: tokens.faintForeground }}>
                    {t`Custom server`}
                  </Text>
                  <Text
                    style={{
                      ...typeScale.caption,
                      fontWeight: fontWeight.medium,
                      color: tokens.mutedForeground,
                    }}
                  >
                    {displayApiHost(apiBase)}
                  </Text>
                </>
              ) : (
                <Text
                  style={{
                    ...typeScale.caption,
                    fontWeight: fontWeight.medium,
                    color: tokens.mutedForeground,
                  }}
                >
                  {t`Use a custom server`}
                </Text>
              )}
            </Pressable>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/**
 * A sign-in field: the card fill with no border, and an ink ring while it has focus. The ring's
 * width is always reserved, so focusing never moves the text. A code field sets its digits large
 * and centred.
 */
function AuthField({
  ref,
  trailing,
  code,
  onFocus,
  onBlur,
  ...props
}: Omit<TextInputProps, "style"> & {
  ref?: Ref<TextInputInstance>;
  trailing?: ReactNode;
  code?: boolean;
}) {
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  const spaced = code && Boolean(props.value);
  return (
    <View
      style={{
        ...shape.field,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: tokens.card,
        borderWidth: fieldFocusRing,
        borderColor: focused ? tokens.foreground : "transparent",
      }}
    >
      <TextInput
        ref={ref}
        placeholderTextColor={tokens.faintForeground}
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
          flex: 1,
          minWidth: 0,
          minHeight: shape.field.minHeight - fieldFocusRing * 2,
          paddingHorizontal: shape.row.paddingHorizontal - fieldFocusRing,
          paddingVertical: 0,
          color: tokens.foreground,
          fontSize: code ? typeScale.title.fontSize : typeScale.body.fontSize,
          fontWeight: code && spaced ? fontWeight.semibold : undefined,
          letterSpacing: spaced ? 8 : undefined,
          textAlign: code ? "center" : undefined,
        }}
      />
      {trailing}
    </View>
  );
}
