import { useLinkFavicon } from "@rakazo/chat-ui/native";
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { Image, StyleSheet, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

/**
 * A vault item's tile: a login's site icon, fetched through the API, or else `children`, the
 * item's kind symbol. Without a `style` it is the 40pt row tile, lifted off the card it sits in.
 */
export function VaultTile({
  origin,
  style,
  children,
}: {
  /** A login's site; other kinds pass nothing. */
  origin?: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  const { icon, unusable } = useLinkFavicon(origin ?? "");
  return (
    <View
      style={[
        style ?? [styles.tile, { backgroundColor: tokens.glassFill }],
        icon ? { backgroundColor: tokens.faviconPlate } : undefined,
      ]}
    >
      {icon ? (
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: icon }}
          style={styles.icon}
          resizeMode="contain"
          onLoad={(event) => {
            // A 1×1 image is a tracking pixel, not an icon.
            const { width, height } = event.nativeEvent.source;
            if (width <= 1 || height <= 1) unusable();
          }}
          onError={unusable}
        />
      ) : (
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { ...shape.tile, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  icon: { width: "65%", height: "65%" },
});
