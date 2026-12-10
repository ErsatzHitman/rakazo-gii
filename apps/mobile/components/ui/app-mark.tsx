import { Image, StyleSheet } from "react-native";
import appMark from "../../assets/app-mark.png";
import { native, useThemedStyles } from "../../lib/native/native";

const DEFAULT_SIZE = 60;

/** The app icon as the home screen shows it: the about footer, and the sign-in hero larger. */
export function AppMark({ size = DEFAULT_SIZE }: { size?: number }) {
  const styles = useThemedStyles(createAppMarkStyles);
  return (
    <Image
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      source={appMark}
      style={[styles.icon, { width: size, height: size, borderRadius: size * 0.225 }]}
    />
  );
}

function createAppMarkStyles() {
  return StyleSheet.create({
    icon: {
      // The iOS icon mask: about 22% corners on the continuous curve.
      borderCurve: "continuous",
      // Keeps the icon's dark edge from melting into a dark page.
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: native.separator,
      overflow: "hidden",
      alignSelf: "center",
    },
  });
}
