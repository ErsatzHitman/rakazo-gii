import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, View } from "react-native";
import { SkeletonList } from "../../components/ui/screen-state";
import { shape } from "../appearance/shape";
import { native, useThemedStyles } from "../native/native";

const SECTIONS = 3;

/** A label bar over a ticket card, repeated, in the size the loaded board's sections will take. */
export function BoardSkeleton() {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t`Loading`}
      style={styles.sections}
    >
      {Array.from({ length: SECTIONS }, (_, index) => (
        <View
          key={index}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.section}
        >
          <View style={styles.heading}>
            <View style={styles.label} />
          </View>
          <SkeletonList rows={1} detail style={styles.card} />
        </View>
      ))}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    sections: { gap: 28 },
    section: { gap: 10 },
    heading: { minHeight: typeScale.secondary.lineHeight, justifyContent: "center" },
    label: {
      ...shape.pill,
      height: 14,
      width: 88,
      marginHorizontal: shape.row.paddingHorizontal,
      backgroundColor: native.fillPressed,
    },
    card: { minHeight: 72, justifyContent: "center" },
  });
}
