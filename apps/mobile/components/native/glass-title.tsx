import { typeScale } from "@rakazo/ui-tokens";
import type { ColorValue } from "react-native";
import { Platform, Text, useWindowDimensions } from "react-native";
import { HEADER_TITLE_MAX_FONT_SCALE } from "../../lib/native/native-controls";
import { fallbackHeaderOptions } from "./sheet-header";

export function AndroidTitle({
  children,
  tintColor,
}: {
  children: string;
  tintColor?: ColorValue;
}) {
  // Apply the system scale once. On Android, the native ellipsis otherwise measures at the
  // unscaled size and the final dot can get cut off when the user enlarges the text.
  const { fontScale } = useWindowDimensions();
  const { fontWeight, fontSize } = typeScale.cardTitle;
  const size = fontSize * Math.min(fontScale, HEADER_TITLE_MAX_FONT_SCALE);
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel={children}
      numberOfLines={1}
      allowFontScaling={false}
      style={{ color: tintColor, fontWeight, fontSize: size, flexShrink: 1, paddingHorizontal: 8 }}
    >
      {children}
    </Text>
  );
}

/** The stack's default header: glass back circle and a centred title (`glass-title.ios` on iOS). */
export function floatingHeaderOptions() {
  const options = fallbackHeaderOptions();
  if (Platform.OS === "android") options.headerTitle = (props) => <AndroidTitle {...props} />;
  return options;
}

export function glassHeaderOptions(title: string) {
  return { title };
}
