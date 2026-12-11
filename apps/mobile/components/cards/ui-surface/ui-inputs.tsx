import { useLingui } from "@lingui/react/macro";
import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import type { UiInputComponent } from "@rakazo/contracts";
import { readPointer, uiOptions, uiSliderStep } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { NativeSegmentedControl } from "../../native/native-segmented-control";
import { NativeSlider } from "../../native/native-slider";
import { NativeSwitch } from "../../native/native-switch";
import { MenuPicker } from "../../ui/menu-picker";
import { CardOption } from "../card-option";
import { cardFieldStyle } from "../card-surface";
import { useUiInputErrorText } from "./ui-input-error";
import type { UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

/** The most options a single-choice control draws as segments; more are rows. */
const SEGMENTS_MAX = 4;
const NO_CHOICE = "";

/** One input's label above its control, and what is wrong with it below once a send was tried. */
function InputFrame({
  component,
  label,
  children,
}: {
  component: UiInputComponent;
  label: string;
  children: ReactNode;
}) {
  const { state, tokens } = useUiRender();
  const errorText = useUiInputErrorText();
  const error = state.errors.get(component.id);
  return (
    <View style={styles.field}>
      {label ? (
        <Text style={[typeScale.label, { color: tokens.mutedForeground }]}>{label}</Text>
      ) : null}
      {children}
      {error ? (
        <Text accessibilityRole="alert" style={[typeScale.caption, { color: tokens.destructive }]}>
          {errorText(component, error)}
        </Text>
      ) : null}
    </View>
  );
}

function useBound(component: UiInputComponent) {
  const { state } = useUiRender();
  return {
    value: readPointer(state.data, component.bind),
    set: (value: unknown) => state.setValue(component.bind, value),
  };
}

export function UiTextField({
  component,
  scope,
}: {
  component: UiOf<"TextField">;
  scope?: UiItemScope;
}) {
  const { tokens, locked } = useUiRender();
  const text = useUiText(scope);
  const [focused, setFocused] = useState(false);
  const { value, set } = useBound(component);
  const label = text(component.label);
  return (
    <InputFrame component={component} label={label}>
      <TextInput
        accessibilityLabel={label || undefined}
        value={typeof value === "string" ? value : ""}
        editable={!locked}
        multiline={component.multiline}
        maxLength={component.maxLength}
        placeholder={text(component.placeholder) || undefined}
        placeholderTextColor={tokens.faintForeground}
        onChangeText={set}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[cardFieldStyle(tokens, focused), component.multiline && styles.multiline]}
      />
    </InputFrame>
  );
}

function parseNumber(text: string): number | undefined {
  const parsed = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(parsed) ? parsed : undefined;
}

export function UiNumberField({
  component,
  scope,
}: {
  component: UiOf<"NumberField">;
  scope?: UiItemScope;
}) {
  const { tokens, locked } = useUiRender();
  const text = useUiText(scope);
  const [focused, setFocused] = useState(false);
  // What was typed is kept while it parses to the stored number, so "1." and "" survive a render.
  const [draft, setDraft] = useState<string>();
  const { value, set } = useBound(component);
  const label = text(component.label);
  const typed = draft !== undefined && (parseNumber(draft) === value || draft === value);
  const shown = typed ? draft : value === undefined || value === null ? "" : String(value);
  return (
    <InputFrame component={component} label={label}>
      <TextInput
        accessibilityLabel={label || undefined}
        value={shown}
        editable={!locked}
        // The number pads have no minus key on iOS.
        keyboardType={
          component.min !== undefined && component.min >= 0
            ? "decimal-pad"
            : "numbers-and-punctuation"
        }
        onChangeText={(next) => {
          setDraft(next);
          // Text that is not a number is kept as typed, so the input reports it.
          set(next.trim() === "" ? null : (parseNumber(next) ?? next));
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={cardFieldStyle(tokens, focused)}
      />
    </InputFrame>
  );
}

export function UiSelect({ component, scope }: { component: UiOf<"Select">; scope?: UiItemScope }) {
  const { t } = useLingui();
  const { state, locked, locale } = useUiRender();
  const text = useUiText(scope);
  const { value, set } = useBound(component);
  const options = uiOptions(component, { data: state.data, locale, ...scope });
  const index = options.findIndex((option) => option.value === value);
  const label = text(component.label);
  return (
    <InputFrame component={component} label="">
      <MenuPicker
        label={label}
        plain
        placeholder={text(component.placeholder) || t`Choose`}
        // The native menu shows its first entry when nothing is chosen, so an optional select
        // offers an empty entry first rather than looking picked.
        choices={[
          ...(component.required ? [] : [{ key: NO_CHOICE, label: t`None` }]),
          ...options.map((option, at) => ({ key: String(at), label: option.label })),
        ]}
        value={index < 0 ? NO_CHOICE : String(index)}
        disabled={locked}
        onChange={(key) => set(key === NO_CHOICE ? null : options[Number(key)]?.value)}
      />
    </InputFrame>
  );
}

export function UiChoice({ component, scope }: { component: UiOf<"Choice">; scope?: UiItemScope }) {
  const { state, tokens, locked, locale } = useUiRender();
  const text = useUiText(scope);
  const { value, set } = useBound(component);
  const options = uiOptions(component, { data: state.data, locale, ...scope });
  const label = text(component.label);
  const chosenAt = options.findIndex((option) => option.value === value);
  const picked = component.multiple ? (Array.isArray(value) ? value : []) : [value];
  const control =
    !component.multiple && options.length <= SEGMENTS_MAX ? (
      <NativeSegmentedControl
        accessibilityLabel={label}
        disabled={locked}
        options={options.map((option, at) => ({ value: String(at), label: option.label }))}
        value={chosenAt < 0 ? undefined : String(chosenAt)}
        onChange={(key) => set(options[Number(key)]?.value)}
      />
    ) : (
      <View style={styles.options}>
        {options.map((option, at) => {
          const chosen = picked.includes(option.value);
          return (
            <CardOption
              key={at}
              tokens={tokens}
              label={option.label}
              chosen={chosen}
              disabled={locked}
              accessibilityState={{ disabled: locked, selected: chosen }}
              onPress={() =>
                set(
                  component.multiple
                    ? options
                        .map((entry) => entry.value)
                        .filter((entry) =>
                          entry === option.value ? !chosen : picked.includes(entry),
                        )
                    : option.value,
                )
              }
            />
          );
        })}
      </View>
    );
  return (
    <InputFrame component={component} label={label}>
      {control}
    </InputFrame>
  );
}

export function UiToggle({ component, scope }: { component: UiOf<"Toggle">; scope?: UiItemScope }) {
  const { tokens, locked } = useUiRender();
  const text = useUiText(scope);
  const { value, set } = useBound(component);
  const label = text(component.label);
  return (
    <InputFrame component={component} label="">
      <View style={styles.toggle}>
        <Text style={[typeScale.body, { flex: 1, color: tokens.foreground }]}>{label}</Text>
        <NativeSwitch
          accessibilityLabel={label}
          value={value === true}
          disabled={locked}
          onValueChange={set}
        />
      </View>
    </InputFrame>
  );
}

export function UiSlider({ component, scope }: { component: UiOf<"Slider">; scope?: UiItemScope }) {
  const { tokens, locked, locale } = useUiRender();
  const text = useUiText(scope);
  const { value, set } = useBound(component);
  const label = text(component.label);
  const current = typeof value === "number" && Number.isFinite(value) ? value : component.min;
  return (
    <InputFrame component={component} label="">
      <View style={styles.sliderHeader}>
        <Text style={[typeScale.label, { flex: 1, color: tokens.mutedForeground }]}>{label}</Text>
        <Text style={[typeScale.label, { color: tokens.foreground }]}>
          {current.toLocaleString(locale)}
        </Text>
      </View>
      <NativeSlider
        accessibilityLabel={label}
        value={current}
        min={component.min}
        max={component.max}
        step={uiSliderStep(component)}
        disabled={locked}
        onValueChange={set}
      />
    </InputFrame>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  multiline: { minHeight: 96, textAlignVertical: "top" },
  options: { gap: 8 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  sliderHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
});
