import { useLingui } from "@lingui/react/macro";
import type { MessageBlock, ToolQuestionDraft, ToolQuestionField } from "@rakazo/contracts";
import {
  toolQuestionInitialDraft,
  toolQuestionSentValues,
  toolQuestionShownStatus,
} from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { useMobileTokens } from "../../lib/native/native";
import { useSave } from "../../lib/query/query";
import { useThreadReadOnly } from "../../lib/thread/thread-read-only";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSwitch } from "../native/native-switch";
import { MenuPicker } from "../ui/menu-picker";
import { CardOutcome } from "./card-outcome";
import { approvalSurface, cardFieldStyle, cardSurface } from "./card-surface";

type ToolQuestionBlock = Extract<MessageBlock, { kind: "tool_question" }>;

const styles = StyleSheet.create({
  card: { maxWidth: 576 },
  heading: { gap: 4 },
  field: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  actions: { gap: 4 },
});

const KEYBOARDS = {
  email: "email-address",
  uri: "url",
  date: "default",
  "date-time": "default",
} as const;

function QuestionField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: ToolQuestionField;
  value: ToolQuestionDraft[string];
  disabled: boolean;
  onChange: (value: ToolQuestionDraft[string]) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  const label = (
    <Text style={[typeScale.label, { color: tokens.mutedForeground }]}>{field.label}</Text>
  );
  const description = field.description ? (
    <Text style={[typeScale.caption, { color: tokens.mutedForeground }]}>{field.description}</Text>
  ) : null;
  if (field.type === "boolean")
    return (
      <View style={styles.field}>
        <View style={styles.row}>
          <Text style={[typeScale.body, { flex: 1, color: tokens.foreground }]}>{field.label}</Text>
          <NativeSwitch
            accessibilityLabel={field.label}
            value={value === true}
            disabled={disabled}
            onValueChange={onChange}
          />
        </View>
        {description}
      </View>
    );
  if (field.type === "choice")
    return (
      <View style={styles.field}>
        <MenuPicker
          label={field.label}
          plain
          // The native menu shows its first entry when nothing is chosen, so an optional choice
          // offers "None" first rather than looking picked.
          choices={[
            ...(field.required ? [] : [{ key: "", label: t`None` }]),
            ...field.options.map((option) => ({ key: option.value, label: option.label })),
          ]}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={onChange}
        />
        {description}
      </View>
    );
  return (
    <View style={styles.field}>
      {label}
      <TextInput
        accessibilityLabel={field.label}
        value={value === undefined ? "" : String(value)}
        editable={!disabled}
        autoCapitalize={field.type === "text" && !field.format ? "sentences" : "none"}
        keyboardType={
          field.type === "number"
            ? // The number pads have no minus key on iOS.
              field.minimum === undefined || field.minimum < 0
              ? "numbers-and-punctuation"
              : field.integer
                ? "number-pad"
                : "decimal-pad"
            : field.format
              ? KEYBOARDS[field.format]
              : "default"
        }
        maxLength={field.type === "text" ? field.maxLength : undefined}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={cardFieldStyle(tokens, focused)}
      />
      {description}
    </View>
  );
}

/**
 * A question a tool's server asked while its call waits. Every word of it is the server's, shown
 * as plain text.
 */
export function ToolQuestionCard({
  block,
  messageId,
  target,
  canAnswer,
}: {
  block: ToolQuestionBlock;
  messageId: string;
  target: MobileArtifactTarget;
  canAnswer: boolean;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const readOnly = useThreadReadOnly();
  const { question } = block;
  const [values, setValues] = useState<ToolQuestionDraft>(() =>
    toolQuestionInitialDraft(question.fields),
  );
  const answer = useSave({
    save: (input: { action: "accept" | "decline"; values?: ToolQuestionDraft }, send) =>
      send("threads/answerToolQuestion", {
        ...target,
        messageId,
        action: input.action,
        ...(input.values ? { values: toolQuestionSentValues(question.fields, input.values) } : {}),
      }),
  });
  const sent = answer.input && !answer.pending && !answer.error ? answer.input.action : undefined;
  const status = toolQuestionShownStatus(block.status, sent);
  const open = status === "pending" && canAnswer && !readOnly;
  return (
    <View
      testID="tool-question-card"
      style={[cardSurface(tokens), open && approvalSurface(tokens), styles.card]}
    >
      <View style={styles.heading}>
        <Text style={[typeScale.label, { color: tokens.mutedForeground }]}>{question.source}</Text>
        <Text style={[typeScale.cardTitle, { color: tokens.foreground }]}>{question.message}</Text>
      </View>
      {open ? (
        <>
          {question.fields.map((field) => (
            <QuestionField
              key={field.name}
              field={field}
              value={values[field.name]}
              disabled={answer.pending}
              onChange={(value) => setValues((now) => ({ ...now, [field.name]: value }))}
            />
          ))}
          <View style={styles.actions}>
            <NativeActionButton
              label={t`Accept`}
              fill
              busy={answer.pending && answer.input?.action === "accept"}
              disabled={answer.pending}
              onPress={() => answer.run({ action: "accept", values })}
            />
            <NativeActionButton
              label={t`Decline`}
              prominence="quiet"
              fill
              disabled={answer.pending}
              busy={answer.pending && answer.input?.action === "decline"}
              onPress={() => answer.run({ action: "decline" })}
            />
          </View>
          {answer.error ? (
            <Text
              accessibilityRole="alert"
              style={[typeScale.caption, { color: tokens.destructive }]}
            >
              {errorText(answer.error, t`Could not submit this answer`)}
            </Text>
          ) : null}
        </>
      ) : status === "pending" ? null : (
        <CardOutcome
          tokens={tokens}
          tone={status === "accepted" ? "done" : status === "declined" ? "declined" : "expired"}
          label={status === "accepted" ? t`Sent` : status === "declined" ? t`Declined` : t`Expired`}
        />
      )}
    </View>
  );
}
