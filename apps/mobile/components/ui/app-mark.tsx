import { giiMark } from "@rakazo/ui-tokens/mark";
import Svg, { Path } from "react-native-svg";
import { useMobileTokens } from "../../lib/native/native";

export function AppMark({ size = 60 }: { size?: number }) {
  const tokens = useMobileTokens();
  return (
    <Svg
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      width={size}
      height={size}
      viewBox={giiMark.viewBox}
    >
      <Path d={giiMark.path} transform={giiMark.transform} fill={tokens.mark} />
    </Svg>
  );
}
