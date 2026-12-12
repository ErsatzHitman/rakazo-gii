import { Image, StyleSheet } from "react-native";
import appMark from "../../assets/app-mark.png";
import monochromeMark from "../../assets/monochrome-icon.png";
import { native, useThemedStyles } from "../../lib/native/native";

const DEFAULT_SIZE = 60;

/** The home screen icon in About and its ink silhouette at sign-in. */
export function AppMark({
  size = DEFAULT_SIZE,
  monochrome,
}: {
  size?: number;
  monochrome?: boolean;
}) {
  const styles = useThemedStyles(createAppMarkStyles);
  return (
    <Image
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      source={monochrome ? monochromeMark : appMark}
      style={[
        monochrome ? styles.silhouette : styles.icon,
        { width: size, height: size, borderRadius: size * 0.225 },
      ]}
    />
  );
}

function createAppMarkStyles() {
  return StyleSheet.create({
    silhouette: { tintColor: native.label, alignSelf: "center" },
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
