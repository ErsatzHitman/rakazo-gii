import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import type { SlashActionId } from "@rakazo/core";
import { truncateSlashDescription } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import type { Ref } from "react";
import type { ScrollViewInstance } from "react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { composerPickerStyle } from "./composer-mention-picker";

const ROW = {
  flexDirection: "row",
  gap: 12,
  minHeight: 48,
  paddingHorizontal: shape.row.paddingHorizontal,
  paddingVertical: 10,
} as const;

/** The skills and shortcuts a `/` in the composer offers: skills first, then the actions. */
export function ComposerSlashPicker({
  skills,
  actions,
  actionLabel,
  highlightedIndex,
  scrollRef,
  onRowLayout,
  onPickSkill,
  onPickAction,
}: {
  skills: AgentSkillCatalogEntry[];
  actions: { id: SlashActionId }[];
  actionLabel: (id: SlashActionId) => string;
  highlightedIndex: number | null;
  scrollRef: Ref<ScrollViewInstance>;
  onRowLayout: (index: number, y: number) => void;
  onPickSkill: (skill: AgentSkillCatalogEntry) => void;
  onPickAction: (id: SlashActionId) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const highlight = (index: number) => (index === highlightedIndex ? tokens.secondary : undefined);
  return (
    <ScrollView
      ref={scrollRef}
      testID="slash-picker"
      keyboardShouldPersistTaps="handled"
      style={composerPickerStyle(tokens)}
    >
      {skills.map((skill, index) => (
        <Pressable
          accessibilityRole="button"
          key={skill.id}
          accessibilityLabel={t`Skill ${ph({ name: skill.name })}`}
          onPress={() => onPickSkill(skill)}
          accessibilityState={{ selected: index === highlightedIndex }}
          onLayout={(event) => onRowLayout(index, event.nativeEvent.layout.y)}
          style={dimOnPress({
            ...ROW,
            alignItems: "flex-start",
            backgroundColor: highlight(index),
          })}
        >
          <View style={{ paddingTop: 2 }}>
            <NativeSymbol
              ios="cube"
              android="cube-outline"
              size={18}
              color={tokens.mutedForeground}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ ...typeScale.body, color: tokens.foreground }}>
              {skill.name}
            </Text>
            <Text
              numberOfLines={1}
              style={{ ...typeScale.caption, color: tokens.mutedForeground, marginTop: 2 }}
            >
              {truncateSlashDescription(skill.description)}
            </Text>
          </View>
        </Pressable>
      ))}
      {actions.map((action, offset) => {
        const index = skills.length + offset;
        return (
          <Pressable
            accessibilityRole="button"
            key={action.id}
            accessibilityLabel={actionLabel(action.id)}
            onPress={() => onPickAction(action.id)}
            accessibilityState={{ selected: index === highlightedIndex }}
            onLayout={(event) => onRowLayout(index, event.nativeEvent.layout.y)}
            style={dimOnPress({ ...ROW, alignItems: "center", backgroundColor: highlight(index) })}
          >
            <NativeSymbol
              ios="gearshape"
              android="settings-outline"
              size={18}
              color={tokens.mutedForeground}
            />
            <Text style={{ ...typeScale.body, flexShrink: 1, color: tokens.foreground }}>
              {actionLabel(action.id)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
