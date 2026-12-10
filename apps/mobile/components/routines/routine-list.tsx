import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { Routine } from "@rakazo/contracts";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSideInsets } from "../../lib/layout/side-insets";
import { hapticImpact } from "../../lib/native/haptics";
import { native, useThemedStyles } from "../../lib/native/native";
import { routineRowDetail, routineRowLabel } from "../../lib/routines/routine";
import { NativeSwitch } from "../native/native-switch";
import { CardRow, useStackedSettings } from "../settings/settings-group";
import { RowTile } from "../ui/row-accessories";

export type RoutineListProps = {
  routines: Routine[];
  timeZone: string | undefined;
  /** False while a delete is in flight. */
  canDelete: boolean;
  onOpen: (routine: Routine) => void;
  onToggle: (routine: Routine, active: boolean) => void;
  onDelete: (routine: Routine) => void;
};

/**
 * A card per routine: its schedule under the name and its switch at the end. iOS adds the system
 * swipe to delete; here a long press deletes.
 */
export function RoutineList({
  routines,
  timeZone,
  canDelete,
  onOpen,
  onToggle,
  onDelete,
}: RoutineListProps) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const stacked = useStackedSettings();
  const sideInsets = useSideInsets();
  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={[styles.content, stacked && styles.compactContent]}
      contentInsetAdjustmentBehavior="automatic"
    >
      {routines.map((routine) => {
        const deleteLabel = t`Delete ${ph({ name: routine.name })}`;
        const switchLabel = t`Active: ${ph({ name: routine.name })}`;
        return (
          <CardRow
            key={routine.id}
            accessibilityRole="button"
            accessibilityLabel={routineRowLabel(routine)}
            // The row is one element for screen readers, so its switch and delete are actions.
            accessibilityActions={[
              { name: "toggle", label: switchLabel },
              ...(canDelete ? [{ name: "delete", label: deleteLabel }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent }) =>
              nativeEvent.actionName === "delete"
                ? onDelete(routine)
                : onToggle(routine, !routine.active)
            }
            title={routine.name}
            detail={routineRowDetail(routine, timeZone)}
            leading={
              // A paused routine quiets only its mark; the name and switch stay at full strength.
              <View style={routine.active ? undefined : styles.pausedMark}>
                <RowTile symbol={{ ios: "clock.arrow.circlepath", android: "time-outline" }} />
              </View>
            }
            onPress={() => onOpen(routine)}
            onLongPress={
              canDelete
                ? () => {
                    hapticImpact();
                    onDelete(routine);
                  }
                : undefined
            }
            trailing={
              <NativeSwitch
                accessibilityLabel={switchLabel}
                value={routine.active}
                onValueChange={(active) => onToggle(routine, active)}
              />
            }
          />
        );
      })}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 10 },
    compactContent: { paddingHorizontal: 8 },
    pausedMark: { opacity: 0.5 },
  });
}
