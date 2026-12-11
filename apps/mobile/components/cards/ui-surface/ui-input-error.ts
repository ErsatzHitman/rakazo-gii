import { useLingui } from "@lingui/react/macro";
import type { UiInputComponent, UiInputError } from "@rakazo/contracts";

/** The short line under an input the person cannot send yet. */
export function useUiInputErrorText() {
  const { t } = useLingui();
  return (input: UiInputComponent, error: UiInputError): string => {
    const min = "min" in input ? input.min : undefined;
    const max = "max" in input ? input.max : undefined;
    switch (error) {
      case "required":
        return t`Required`;
      case "min":
        return min === undefined ? t`Too low` : t`At least ${min}`;
      case "max":
        return max === undefined ? t`Too high` : t`At most ${max}`;
      case "length":
        return t`Too long`;
      case "choice":
        return input.type === "NumberField" || input.type === "Slider"
          ? t`Enter a number`
          : t`Choose an option`;
    }
  };
}
