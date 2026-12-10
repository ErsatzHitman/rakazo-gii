import { typeScale } from "@rakazo/ui-tokens";
import { Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { accountInitial } from "./account-avatar";

/**
 * A list row's leading mark for a person (round) or a Space or organization (a rounded tile): the
 * name's first letter in ink on a lifted fill, quieter than the ink `AccountAvatar` that marks
 * the signed-in person. The row's title already says the name, so screen readers skip it.
 */
export function InitialAvatar({ name, round = false }: { name: string; round?: boolean }) {
  const tokens = useMobileTokens();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        ...shape.tile,
        ...(round && { borderRadius: shape.tile.width / 2 }),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.glassFill,
      }}
    >
      <Text allowFontScaling={false} style={{ ...typeScale.cardTitle, color: tokens.foreground }}>
        {accountInitial(name)}
      </Text>
    </View>
  );
}
