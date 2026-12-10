import { fontWeight } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

/** The first letter of the person's name or email, for their avatar. */
export function accountInitial(label: string): string {
  return Array.from(label.trim())[0]?.toLocaleUpperCase() ?? "";
}

/**
 * The person's mark: their initial on an ink circle. Bots carry the app's only colour, so the
 * person stays monochrome. The name beside it is what screen readers announce.
 */
export function AccountAvatar({ label, size = 52 }: { label: string; size?: number }) {
  const tokens = useMobileTokens();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.primary,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          color: tokens.primaryForeground,
          fontSize: Math.round(size * 0.42),
          fontWeight: fontWeight.semibold,
        }}
      >
        {accountInitial(label)}
      </Text>
    </View>
  );
}
