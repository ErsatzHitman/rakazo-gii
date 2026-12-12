import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { normalizeRunError } from "@rakazo/core";
import { translateRunError } from "@rakazo/i18n/run-error";
import { typeScale } from "@rakazo/ui-tokens";
import { useEffect, useMemo, useReducer, useState } from "react";
import { Platform, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { iconSize, shape } from "../../lib/appearance/shape";
import { runErrorDiagnostic, runErrorWhatHappened } from "../../lib/cards/run-error-presentation";
import { useDateLocale } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import { useCopyFeedback } from "../../lib/native/use-copy-feedback";
import { NativeSymbol } from "../native/native-symbol";
import { SheetCloseButton } from "../native/sheet-close-button";
import { RunErrorAction, RunErrorTextAction } from "./run-error-actions";
import { RunErrorSheetContainer } from "./run-error-sheet-container";

/** Saved provider diagnostics do not identify the credential owner. */
export function useRunError(details: string | null, includeReset = true) {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const [clockVersion, refreshClock] = useReducer((version: number) => version + 1, 0);
  const error = details
    ? normalizeRunError(
        details,
        (message, values) => {
          if (!includeReset && message === "{summary} Resets {date}.")
            return String(values?.summary ?? "");
          if (message === "Your OpenRouter") return "OpenRouter";
          if (message === "Your OpenAI") return "OpenAI";
          if (message === "Your Anthropic") return "Anthropic";
          if (message === "Your model provider") return t`Model provider`;
          return translateRunError(message, values);
        },
        dateLocale,
        Date.now(),
      )
    : null;
  const resetAt = error?.resetAt;
  const untilReset = useMemo(
    () => (resetAt ? Math.min(2_147_483_647, Math.max(0, resetAt - Date.now())) : null),
    [resetAt, clockVersion],
  );
  useTimeout(refreshClock, untilReset, clockVersion);
  return error;
}

export function RunErrorSheet({
  details,
  summary,
  onClose,
  action,
}: {
  details: string | null;
  /** A headline that knows more than the error text, such as why computer hours ran out. */
  summary?: string;
  onClose: () => void;
  /** The one action that fixes the failure. */
  action?: { label: string; onPress: () => void } | null;
}) {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const error = useRunError(details, false);
  const { copiedKey, copy } = useCopyFeedback();
  const [technical, setTechnical] = useState(false);
  useEffect(() => setTechnical(false), [details]);
  if (!error || !details) return null;
  const diagnostic = runErrorDiagnostic(error, dateLocale);
  const whatHappened = runErrorWhatHappened(error);
  return (
    <RunErrorSheetContainer onClose={onClose} expanded={technical} label={summary ?? error.summary}>
      <View
        accessibilityViewIsModal
        style={{
          flex: Platform.OS === "ios" ? undefined : 1,
          backgroundColor: tokens.dialog,
          paddingTop: Platform.OS === "ios" ? 16 : insets.top + 16,
          paddingBottom: Platform.OS === "ios" ? 0 : insets.bottom,
        }}
      >
        {/* Android's native sheet wraps this in its own scroll view, so nested scrolling must be on. */}
        <ScrollView
          nestedScrollEnabled
          style={{ flexGrow: 0, maxHeight: height * 0.9 - 28 }}
          contentContainerStyle={{
            paddingHorizontal: shape.row.paddingHorizontal,
            paddingBottom: 24,
            gap: 16,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
            <View
              style={{
                ...shape.circle,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: tokens.card,
              }}
            >
              <NativeSymbol
                ios="exclamationmark.triangle"
                android="warning-outline"
                size={iconSize.circle}
                color={tokens.warning}
              />
            </View>
            <View style={{ flex: 1 }} />
            <SheetCloseButton onPress={onClose} />
          </View>
          <View style={{ gap: 8 }}>
            <Text
              accessibilityRole="header"
              style={{ ...typeScale.headline, color: tokens.foreground }}
            >
              {summary ?? error.summary}
            </Text>
            {whatHappened ? (
              <Text style={{ ...typeScale.body, color: tokens.mutedForeground }}>
                {whatHappened}
              </Text>
            ) : null}
          </View>
          {action ? <RunErrorAction label={action.label} onPress={action.onPress} fill /> : null}
          <RunErrorTextAction
            label={t`Technical details`}
            expanded={technical}
            onPress={() => setTechnical(!technical)}
          />
          {technical ? (
            <>
              <View
                style={{
                  ...shape.card,
                  backgroundColor: tokens.card,
                  padding: 16,
                  gap: 14,
                }}
              >
                {[
                  [t`Status`, diagnostic.status],
                  [t`Provider message`, diagnostic.message],
                  [t`Limit`, diagnostic.limit],
                  [t`Resets`, diagnostic.resets],
                ].map(([label, value]) =>
                  value ? (
                    <View key={label} style={{ gap: 4 }}>
                      <Text style={{ ...typeScale.label, color: tokens.mutedForeground }}>
                        {label}
                      </Text>
                      <Text selectable style={{ ...typeScale.body, color: tokens.foreground }}>
                        {value}
                      </Text>
                    </View>
                  ) : null,
                )}
              </View>
              <RunErrorTextAction
                label={copiedKey === details ? t`Copied` : t`Copy`}
                onPress={() => void copy(details, details)}
              />
            </>
          ) : null}
        </ScrollView>
      </View>
    </RunErrorSheetContainer>
  );
}
