import type { TextInputProps } from "react-native";
import { FormField } from "../settings/form-field";

/** Model identifiers and credentials must retain the exact characters entered. */
export function ModelTextField({
  onPage,
  ...props
}: Omit<TextInputProps, "style"> & { onPage?: boolean }) {
  return <FormField autoCorrect={false} autoCapitalize="none" nested={onPage} {...props} />;
}
