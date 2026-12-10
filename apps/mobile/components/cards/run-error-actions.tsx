import { useWindowDimensions } from "react-native";
import { NativeActionButton } from "../native/native-action-button";

/**
 * The one action that fixes a failed run. It fills its row when asked (a sheet's main action) and
 * once large text would crowd it.
 */
export function RunErrorAction({
  label,
  onPress,
  busy,
  fill = false,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  fill?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <NativeActionButton
      label={label}
      onPress={onPress}
      prominence="primary"
      fill={fill || fontScale > 1.3}
      busy={busy}
    />
  );
}

export function RunErrorTextAction({
  label,
  onPress,
  expanded,
}: {
  label: string;
  onPress: () => void;
  expanded?: boolean;
}) {
  return (
    <NativeActionButton
      variant="text"
      label={label}
      onPress={onPress}
      fill={false}
      icon={
        expanded === undefined
          ? undefined
          : {
              ios: expanded ? "chevron.down" : "chevron.right",
              android: expanded ? "chevron-down" : "chevron-forward",
            }
      }
    />
  );
}
