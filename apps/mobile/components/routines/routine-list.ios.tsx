import {
  Button,
  HStack,
  Image,
  List,
  Section,
  SwipeActions,
  Text,
  Toggle,
  VStack,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  labelStyle,
  labelsHidden,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listRowSpacing,
  padding,
  scrollContentBackground,
  shapes,
  tint,
  toggleStyle,
} from "@expo/ui/swift-ui/modifiers";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { PlatformColor } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { native, useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { routineRowDetail, routineRowLabel } from "../../lib/routines/routine";
import { NativeInsetList, useInsetListEdges } from "../native/native-inset-list";
import type { RoutineListProps } from "./routine-list";

/**
 * A SwiftUI inset list, for the system switch and swipe to delete. Spacing the rows apart makes
 * each routine its own card, as on Android.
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
  const edges = useInsetListEdges();
  const tokens = useMobileTokens();
  // Re-rendered with the appearance, so the rows read the new theme's `native` colours.
  useResolvedAppearance();
  return (
    // The app's settings colours, as on the profile, instead of the system grouped ones.
    <NativeInsetList
      background={native.groupedPage}
      modifiers={[scrollContentBackground("hidden"), listRowSpacing(10)]}
    >
      <Section modifiers={edges.modifiers} header={edges.header} footer={edges.footer}>
        <List.ForEach>
          {routines.map((routine) => {
            const detail = routineRowDetail(routine, timeZone);
            const switchLabel = t`Active: ${ph({ name: routine.name })}`;
            return (
              <SwipeActions
                key={routine.id}
                modifiers={[
                  listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
                  listRowBackground(native.groupedCell),
                  listRowSeparator("hidden"),
                ]}
              >
                <HStack
                  spacing={12}
                  modifiers={[
                    padding({ horizontal: shape.row.paddingHorizontal, vertical: 14 }),
                    frame({ minHeight: shape.row.minHeight }),
                  ]}
                >
                  <ZStack
                    modifiers={[
                      frame({ width: shape.tile.width, height: shape.tile.height }),
                      background(
                        tokens.glassFill,
                        shapes.roundedRectangle({ cornerRadius: shape.tile.borderRadius }),
                      ),
                    ]}
                  >
                    <Image
                      systemName={routine.active ? "clock.arrow.circlepath" : "pause"}
                      modifiers={[font({ size: 20 }), foregroundStyle(tokens.foreground)]}
                    />
                  </ZStack>
                  <Button
                    onPress={() => onOpen(routine)}
                    modifiers={[buttonStyle("plain"), accessibilityLabel(routineRowLabel(routine))]}
                  >
                    <VStack
                      alignment="leading"
                      spacing={3}
                      modifiers={[
                        frame({ maxWidth: Number.POSITIVE_INFINITY, alignment: "leading" }),
                        contentShape(shapes.rectangle()),
                      ]}
                    >
                      <Text
                        modifiers={[
                          font({ textStyle: "body", weight: "semibold" }),
                          foregroundStyle(tokens.foreground),
                        ]}
                      >
                        {routine.name}
                      </Text>
                      {detail ? (
                        <Text
                          modifiers={[
                            font({ textStyle: "subheadline" }),
                            foregroundStyle({ type: "hierarchical", style: "secondary" }),
                          ]}
                        >
                          {detail}
                        </Text>
                      ) : null}
                    </VStack>
                  </Button>
                  <Toggle
                    isOn={routine.active}
                    label={switchLabel}
                    onIsOnChange={(active) => onToggle(routine, active)}
                    modifiers={[
                      toggleStyle("switch"),
                      labelsHidden(),
                      accessibilityLabel(switchLabel),
                    ]}
                  />
                </HStack>
                {canDelete ? (
                  <SwipeActions.Actions allowsFullSwipe={false}>
                    <Button
                      label={t`Delete`}
                      systemImage="trash"
                      modifiers={[
                        labelStyle("iconOnly"),
                        // Red by tint, not the destructive role: SwiftUI removes a row as soon
                        // as a destructive swipe button is tapped, even when the alert is cancelled.
                        tint(PlatformColor("systemRed")),
                        accessibilityLabel(t`Delete ${ph({ name: routine.name })}`),
                      ]}
                      onPress={() => onDelete(routine)}
                    />
                  </SwipeActions.Actions>
                ) : null}
              </SwipeActions>
            );
          })}
        </List.ForEach>
      </Section>
    </NativeInsetList>
  );
}
