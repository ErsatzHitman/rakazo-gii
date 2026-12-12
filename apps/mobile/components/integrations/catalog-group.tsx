import type { ReactNode } from "react";
import { Children, Fragment, isValidElement } from "react";
import type { AccessibilityRole } from "react-native";
import { Pressable, Text, View } from "react-native";
import { useThemedStyles } from "../../lib/native/native";
import { createIntegrationsStyles } from "./integrations-styles";

/**
 * Catalog rows on one borderless card, with hairlines that start at the rows' text. An optional
 * sentence-case label sits above it, or `header` for a label with an action beside it. Rows may
 * carry their own buttons, which a `SettingsRow` cannot. Nothing is drawn without a row.
 */
export function CatalogGroup({
  label,
  header,
  testID,
  inset = "tile",
  children,
}: {
  label?: string;
  header?: ReactNode;
  testID?: string;
  /** Where the hairlines start: past a leading tile, or at the row's edge when rows have none. */
  inset?: "tile" | "text";
  children: ReactNode;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const rows = Children.toArray(children).filter(isValidElement);
  if (!rows.length) return null;
  const card = (
    <View style={styles.group}>
      {rows.map((row, index) => (
        <Fragment key={row.key}>
          {index > 0 ? (
            <View style={inset === "tile" ? styles.separator : styles.toolSeparator} />
          ) : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
  if (!label && !header) return testID ? <View testID={testID}>{card}</View> : card;
  return (
    <View testID={testID} style={styles.section}>
      {header ?? (
        <Text accessibilityRole="header" style={styles.sectionLabel}>
          {label}
        </Text>
      )}
      {card}
    </View>
  );
}

/**
 * One row of a `CatalogGroup`: its tile, a title, an optional detail (two lines, or `detailLines`),
 * and what it ends with. With `onPress` the whole row is the button and highlights under the finger.
 */
export function CatalogRow({
  leading,
  title,
  detail,
  detailLines = 2,
  trailing,
  onPress,
  testID,
  accessibilityLabel,
  accessibilityRole = "button",
}: {
  leading: ReactNode;
  title: string;
  detail?: string | null;
  detailLines?: number;
  trailing?: ReactNode;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const content = (
    <>
      {leading}
      <View style={styles.columns}>
        <View style={styles.columnTitle}>
          <Text style={styles.title}>{title}</Text>
          {detail ? (
            <Text numberOfLines={detailLines} style={styles.secondary}>
              {detail}
            </Text>
          ) : null}
        </View>
        {trailing}
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View testID={testID} accessibilityLabel={accessibilityLabel} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      {content}
    </Pressable>
  );
}
