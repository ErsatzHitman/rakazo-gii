import { useLingui } from "@lingui/react/macro";
import { BOT_INSTRUCTIONS_MAX_LENGTH } from "@rakazo/contracts";
import { resolveAskChoice } from "@rakazo/core";
import { routineApprovalActionLabel } from "@rakazo/i18n/routine-approval";
import { useState } from "react";
import type { ViewProps } from "react-native";
import { Alert, StyleSheet, TextInput, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import type { AskAction } from "../../lib/cards/ask-action-label";
import { askActionLabel } from "../../lib/cards/ask-action-label";
import { useResolvedAppearance } from "../../lib/native/native";
import { MenuView } from "../menus/menu-view";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import { CardOption } from "./card-option";
import { cardFieldStyle } from "./card-surface";

const styles = StyleSheet.create({
  instructions: { minHeight: 96, textAlignVertical: "top" },
  more: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44,
    minHeight: 44,
  },
  moreFace: {
    ...shape.circleCompact,
    alignItems: "center",
    justifyContent: "center",
  },
});

export function AskActions({
  actions,
  site,
  approval,
  instructions,
  routineUpdate,
  disabled,
  selectedAnswer,
  onAnswer,
  accessibilityActions,
  onAccessibilityAction,
}: {
  actions: AskAction[];
  site?: string;
  approval: boolean;
  instructions?: string;
  routineUpdate?: boolean;
  disabled?: boolean;
  selectedAnswer?: string;
  onAnswer: (answer: string) => Promise<void>;
  accessibilityActions?: ViewProps["accessibilityActions"];
  onAccessibilityAction?: ViewProps["onAccessibilityAction"];
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(instructions ?? "");
  const [focused, setFocused] = useState(false);
  const submitting = pendingAction !== null;
  const always = routineUpdate && actions.some((action) => action.id === "always");
  const displayActions =
    instructions !== undefined
      ? actions.flatMap((action) =>
          action.id === "allow"
            ? [action, { id: "edit", label: editing ? t`Cancel` : t`Edit` }]
            : [action],
        )
      : actions;

  const inlineActions = always
    ? displayActions.filter((action) => action.id !== "always")
    : displayActions;

  async function submit(answer: string) {
    if (disabled || submitting) return;
    setPendingAction(answer);
    try {
      await onAnswer(answer);
    } catch (error) {
      Alert.alert(t`Could not submit answer`, errorText(error, t`Please try again.`));
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <View style={{ marginTop: 14, gap: 8 }}>
      {editing ? (
        <TextInput
          accessibilityLabel={t`Instructions`}
          multiline
          maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
          value={draft}
          onChangeText={setDraft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[cardFieldStyle(tokens, focused), styles.instructions]}
        />
      ) : null}
      <View
        style={{
          flexDirection: approval ? "row" : "column",
          // Option rows stack full width; a wrapping column sizes its line to the
          // widest row's own width, which collapses stretched rows.
          flexWrap: approval ? "wrap" : "nowrap",
          gap: 8,
        }}
      >
        {inlineActions.map((action) => {
          const emphasized = action.id === "allow" || action.id === "always";
          if (instructions !== undefined)
            return (
              <NativeActionButton
                key={action.id}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                label={
                  action.id === "edit"
                    ? action.label
                    : action.id === "allow"
                      ? t`Apply`
                      : t`Dismiss`
                }
                prominence={emphasized ? "primary" : "secondary"}
                fill={false}
                disabled={disabled || submitting}
                busy={pendingAction === action.id || (action.id === "allow" && submitting)}
                onPress={() =>
                  action.id === "edit"
                    ? setEditing((value) => !value)
                    : void submit(
                        editing && action.id === "allow"
                          ? JSON.stringify({ instructions: draft })
                          : action.id,
                      )
                }
              />
            );
          const label =
            (routineUpdate && routineApprovalActionLabel(action.id)) ||
            askActionLabel(action, { approval, site });
          if (approval)
            return (
              <NativeActionButton
                key={action.id}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                label={label}
                prominence={emphasized ? "primary" : "secondary"}
                fill={false}
                disabled={disabled || submitting}
                busy={pendingAction === action.id}
                onPress={() => void submit(action.id)}
              />
            );
          // A question's options read as a list of answers, not a stack of call-to-action pills.
          const chosen =
            selectedAnswer !== undefined &&
            resolveAskChoice(selectedAnswer, actions)?.id === action.id;
          const inactive = disabled || submitting;
          return (
            <CardOption
              key={action.id}
              tokens={tokens}
              label={label}
              chosen={chosen}
              faded={inactive && !chosen && pendingAction !== action.id}
              busy={pendingAction === action.id}
              accessibilityState={{
                disabled: inactive,
                // Options carry a selection state only once the question has an answer.
                ...(selectedAnswer === undefined ? {} : { selected: chosen }),
              }}
              accessibilityActions={accessibilityActions}
              onAccessibilityAction={onAccessibilityAction}
              disabled={inactive}
              onPress={() => void submit(action.id)}
            />
          );
        })}
        {always ? (
          <RoutineApprovalMenu
            disabled={disabled || submitting}
            busy={pendingAction === "always"}
            onApprove={() => void submit("always")}
          />
        ) : null}
      </View>
    </View>
  );
}

function RoutineApprovalMenu({
  disabled,
  busy,
  onApprove,
}: {
  disabled: boolean | undefined;
  busy: boolean;
  onApprove: () => void;
}) {
  const { t } = useLingui();
  const appearance = useResolvedAppearance();
  const tokens = mobileTokens();
  return (
    <MenuView
      actions={[
        {
          id: "always",
          image: "checkmark.shield",
          title: routineApprovalActionLabel("always") ?? "",
          attributes: { disabled },
        },
      ]}
      colorScheme={appearance}
      onPressAction={onApprove}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityState={{ disabled, busy }}
        accessibilityLabel={busy ? t`Sending…` : t`More approval options`}
        style={styles.more}
      >
        <View style={[styles.moreFace, { backgroundColor: tokens.secondary }]}>
          <NativeSymbol
            ios="ellipsis"
            android="ellipsis-horizontal"
            size={18}
            color={tokens.foreground}
          />
        </View>
      </View>
    </MenuView>
  );
}
