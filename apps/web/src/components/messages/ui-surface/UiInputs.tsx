import { useLingui } from "@lingui/react/macro";
import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import type { UiInputComponent, UiInputError, UiOption } from "@rakazo/contracts";
import { readPointer, uiOptions, uiSliderStep } from "@rakazo/contracts";
import {
  Field,
  FieldError,
  FieldLabel,
  Input,
  OptionSelect,
  SwitchField,
  Textarea,
} from "@rakazo/ui-web";
import { Slider } from "@rakazo/ui-web/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web/components/ui/toggle-group";
import { useId } from "react";
import { useUiText, useUiView } from "./ui-view";

type Scope = UiItemScope | undefined;
type Of<T extends UiInputComponent["type"]> = Extract<UiInputComponent, { type: T }>;

function useErrorText() {
  const { t } = useLingui();
  return (component: UiInputComponent, error: UiInputError): string => {
    switch (error) {
      case "required":
        return t`Required`;
      case "min": {
        const min = "min" in component ? component.min : undefined;
        return min === undefined ? t`Too low` : t`At least ${min}`;
      }
      case "max": {
        const max = "max" in component ? component.max : undefined;
        return max === undefined ? t`Too high` : t`At most ${max}`;
      }
      case "length":
        return t`Too long`;
      case "choice":
        return component.type === "Select" || component.type === "Choice"
          ? t`Choose from the options`
          : t`Not a valid value`;
    }
  };
}

/** An input drawn as a labelled field, with the reason it cannot be sent when it has one. */
export function UiInput({ component, scope }: { component: UiInputComponent; scope: Scope }) {
  const { state, locked } = useUiView();
  const text = useUiText();
  const errorText = useErrorText();
  const id = useId();
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const error = state.errors.get(component.id);
  const label = text(component.label, scope);
  const value = readPointer(state.data, component.bind);
  const common = { id, disabled: locked };

  if (component.type === "Toggle") {
    return (
      <SwitchField
        label={label}
        checked={value === true}
        disabled={locked}
        onCheckedChange={(checked) => state.setValue(component.bind, checked)}
      />
    );
  }

  const control = (() => {
    switch (component.type) {
      case "TextField": {
        const props = {
          ...common,
          value: typeof value === "string" ? value : "",
          placeholder:
            component.placeholder === undefined ? undefined : text(component.placeholder, scope),
          "aria-invalid": error ? true : undefined,
          "aria-describedby": error ? errorId : undefined,
          dir: "auto",
          onChange: (event: { target: { value: string } }) =>
            state.setValue(component.bind, event.target.value),
        } as const;
        return component.multiline ? <Textarea {...props} /> : <Input {...props} />;
      }
      case "NumberField":
        return (
          <Input
            {...common}
            type="number"
            inputMode="decimal"
            value={typeof value === "number" ? String(value) : ""}
            min={component.min}
            max={component.max}
            step={component.step ?? "any"}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === "") state.setValue(component.bind, null);
              else if (Number.isFinite(Number(raw))) state.setValue(component.bind, Number(raw));
            }}
          />
        );
      case "Select":
        return <UiSelect component={component} scope={scope} id={id} />;
      case "Choice":
        return <UiChoice component={component} scope={scope} labelId={labelId} />;
      case "Slider":
        return (
          <UiSlider
            component={component}
            value={typeof value === "number" ? value : component.min}
            labelId={labelId}
          />
        );
    }
  })();

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel
        id={labelId}
        htmlFor={component.type === "Choice" || component.type === "Slider" ? undefined : id}
        className="justify-between"
      >
        <span dir="auto">{label}</span>
        {component.type === "Slider" ? (
          <span className="text-muted-foreground tabular-nums">
            {typeof value === "number" ? value : component.min}
          </span>
        ) : null}
      </FieldLabel>
      {control}
      {error ? <FieldError id={errorId}>{errorText(component, error)}</FieldError> : null}
    </Field>
  );
}

function useOptions(component: Of<"Select" | "Choice">, scope: Scope): UiOption[] {
  const { state, locale } = useUiView();
  return uiOptions(component, { data: state.data, locale, ...scope });
}

function UiSelect({ component, scope, id }: { component: Of<"Select">; scope: Scope; id: string }) {
  const { state, locked } = useUiView();
  const text = useUiText();
  const options = useOptions(component, scope);
  const value = readPointer(state.data, component.bind);
  const picked = options.findIndex((option) => option.value === value);
  return (
    <OptionSelect
      id={id}
      // An option's value can be a number or a flag, so the menu works in places.
      value={picked < 0 ? null : String(picked)}
      options={options.map((option, index) => ({ value: String(index), label: option.label }))}
      placeholder={
        component.placeholder === undefined ? undefined : text(component.placeholder, scope)
      }
      disabled={locked}
      onValueChange={(key) => {
        const option = options[Number(key)];
        if (option) state.setValue(component.bind, option.value);
      }}
    />
  );
}

function UiChoice({
  component,
  scope,
  labelId,
}: {
  component: Of<"Choice">;
  scope: Scope;
  labelId: string;
}) {
  const { state, locked } = useUiView();
  const options = useOptions(component, scope);
  const value = readPointer(state.data, component.bind);
  const chosen = (Array.isArray(value) ? value : [value])
    .map((entry) => options.findIndex((option) => option.value === entry))
    .filter((index) => index >= 0)
    .map(String);
  return (
    <ToggleGroup
      multiple={component.multiple === true}
      variant="outline"
      size="sm"
      spacing={1}
      aria-labelledby={labelId}
      className="max-w-full flex-wrap"
      disabled={locked}
      value={chosen}
      onValueChange={(keys: string[]) => {
        const picked = keys.flatMap((key) =>
          options[Number(key)] ? [options[Number(key)]!.value] : [],
        );
        state.setValue(component.bind, component.multiple ? picked : (picked[0] ?? null));
      }}
    >
      {options.map((option, index) => (
        <ToggleGroupItem key={index} value={String(index)}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function UiSlider({
  component,
  value,
  labelId,
}: {
  component: Of<"Slider">;
  value: number;
  labelId: string;
}) {
  const { state, locked } = useUiView();
  return (
    <Slider
      aria-labelledby={labelId}
      min={component.min}
      max={component.max}
      step={uiSliderStep(component)}
      disabled={locked}
      value={[value]}
      onValueChange={(next) => {
        const picked = Array.isArray(next) ? next[0] : next;
        if (picked !== undefined) state.setValue(component.bind, picked);
      }}
    />
  );
}
