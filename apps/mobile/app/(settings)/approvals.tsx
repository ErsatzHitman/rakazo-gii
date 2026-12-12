import { useLingui } from "@lingui/react/macro";
import type { ActionApprovalRule } from "@rakazo/contracts";
import {
  APPROVAL_RULE_EFFECTS,
  approvalRuleApplies,
  approvalRuleEffectChoices,
  approvalRuleLabel,
  approvalRuleParts,
} from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MenuView } from "../../components/menus/menu-view";
import { NativeSymbol } from "../../components/native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { RowTile } from "../../components/ui/row-accessories";
import {
  EmptyState,
  ErrorState,
  Reveal,
  SkeletonList,
  useLoadedLate,
} from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { queryClient, targetRpcQuery, useSave } from "../../lib/query/query";
import { settingsTarget } from "../../lib/query/settings-target";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";

type RuleAction = ActionApprovalRule["effect"] | "remove";

const RULE_SYMBOLS = {
  site: { ios: "globe", android: "globe-outline" },
  category: { ios: "checkmark.shield", android: "shield-checkmark-outline" },
  tool: { ios: "wrench.and.screwdriver", android: "construct-outline" },
} as const;

/** An app tool rule shows its app as the title and its action below; other rules keep one line. */
function ruleText(rule: ActionApprovalRule) {
  const label = approvalRuleLabel(rule);
  const parts = approvalRuleParts(rule);
  return parts
    ? { label, title: parts.app, detail: parts.action }
    : { label, title: label, detail: undefined };
}

/**
 * The apps, tools and sites allowed, asked about or blocked, grouped by which. Rules come from
 * approval cards or are picked from a list; the approval mode itself is a row in settings. Opened
 * with a Space, it edits that Space's override instead of the account's.
 */
export default function ApprovalRules() {
  const { spaceId } = useLocalSearchParams<{ spaceId?: string }>();
  const target = useMemo(() => settingsTarget(spaceId), [spaceId]);
  const scope = target.scope;
  const { t } = useLingui();
  const router = useRouter();
  const colorScheme = useResolvedAppearance();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const rulesRead = targetRpcQuery(target, "approvalRules/list", { scope });
  const rulesQuery = useQuery(rulesRead, queryClient);
  const modeQuery = useQuery(targetRpcQuery(target, "autoReview/get", { scope }), queryClient);
  // Null until the first load lands.
  const rules = rulesQuery.data ?? null;
  const loadedLate = useLoadedLate(rules !== null);
  // The approval mode, which decides which rules apply. Dims only once a fresh read confirms it,
  // so a failed one never leaves stale dimming.
  const mode = modeQuery.isFetching || modeQuery.isError ? null : (modeQuery.data?.mode ?? null);
  const loadError = rulesQuery.error
    ? errorText(rulesQuery.error, t`Something went wrong. Try again.`)
    : null;
  const { refetch: refetchRules } = rulesQuery;
  const { refetch: refetchMode } = modeQuery;

  useFocusEffect(
    useCallback(() => {
      void refetchRules();
      void refetchMode();
    }, [refetchRules, refetchMode]),
  );

  const setRules = (update: (current: ActionApprovalRule[]) => ActionApprovalRule[]) =>
    queryClient.setQueryData(rulesRead.queryKey, (current) => current && update(current));

  const change = useSave({
    target,
    save: async ({ rule, action }: { rule: ActionApprovalRule; action: RuleAction }, send) => {
      // A read that started before a save never shows what it replaced.
      await queryClient.cancelQueries({ queryKey: rulesRead.queryKey });
      // Keeping the rules shown also clears a failed refresh's error.
      setRules((current) => current);
      if (action === "remove") {
        await send("approvalRules/remove", { scope, id: rule.id });
        setRules((current) => current.filter((entry) => entry.id !== rule.id));
        return;
      }
      if (
        action === rule.effect ||
        rule.matchKind === "category" ||
        !approvalRuleEffectChoices(rule).includes(action)
      )
        return;
      const saved = await send("approvalRules/set", {
        scope,
        effect: action,
        matchKind: rule.matchKind,
        matchValue: rule.matchValue,
      });
      // Saving replaces every other rule on the same match, whatever its case.
      const value = rule.matchValue.toLowerCase();
      setRules((current) =>
        current.flatMap((entry) => {
          if (entry.id === rule.id) return [saved];
          const sameMatch =
            entry.matchKind === rule.matchKind && entry.matchValue.toLowerCase() === value;
          return sameMatch ? [] : [entry];
        }),
      );
    },
  });
  const pending = change.pending;
  const error = change.error ? errorText(change.error, t`Could not save that preference`) : null;

  const showHeaderAdd = rules !== null && rules.length > 0 && !loadError;
  const openAddRule = () =>
    router.push({
      pathname: "/approval-rule-add",
      params: target.scope === "space" ? { spaceId: target.spaceId } : {},
    });
  useScreenHeader({
    title: t`Approval rules`,
    action: showHeaderAdd
      ? {
          label: t`Add rule`,
          prominence: "secondary",
          icon: { ios: "plus", android: "add" },
          onPress: openAddRule,
        }
      : null,
  });

  const groupTitles: Record<ActionApprovalRule["effect"], string> = {
    always_allow: t`Always allow`,
    require_approval: t`Always ask`,
    deny: t`Blocked`,
  };
  const groups = APPROVAL_RULE_EFFECTS.map((effect) => ({ effect, title: groupTitles[effect] }));

  const failure = error ?? loadError;
  const shownError = error ?? (rules ? loadError : null);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        {failure && !rules ? (
          <ErrorState
            message={failure}
            onRetry={() => {
              if (change.error) change.reset();
              void queryClient.resetQueries({ queryKey: rulesRead.queryKey });
              void refetchMode();
            }}
            inline
          />
        ) : shownError ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {shownError}
          </Text>
        ) : null}
        {!rules && !failure ? <SkeletonList rows={2} tile detail /> : null}
        {rules?.length === 0 ? (
          <EmptyState
            symbol={{ ios: "checkmark.shield", android: "shield-checkmark-outline" }}
            title={t`No rules yet`}
            action={{ label: t`Add rule`, onPress: openAddRule }}
          />
        ) : null}
        {rules?.length ? (
          <Reveal when={loadedLate} style={styles.groups}>
            {groups.map(({ effect, title: groupTitle }) => (
              <SettingsGroup key={effect} label={groupTitle} leadingWidth={shape.tile.width}>
                {rules
                  ?.filter((rule) => rule.effect === effect)
                  .map((rule) => {
                    const { label, title, detail } = ruleText(rule);
                    const symbol = RULE_SYMBOLS[rule.matchKind as keyof typeof RULE_SYMBOLS];
                    const effects = approvalRuleEffectChoices(rule);
                    return (
                      <RuleMenu
                        key={rule.id}
                        actions={[
                          ...groups
                            .filter((group) => effects.includes(group.effect))
                            .map((group) => ({
                              id: group.effect,
                              image: (
                                {
                                  always_allow: "checkmark.shield",
                                  require_approval: "lock",
                                  deny: "xmark.circle",
                                } as const
                              )[group.effect],
                              title: group.title,
                              state:
                                rule.effect === group.effect ? ("on" as const) : ("off" as const),
                            })),
                          {
                            id: "remove",
                            image: "minus.circle",
                            title: t`Remove`,
                            attributes: { destructive: true },
                          },
                        ]}
                        colorScheme={colorScheme}
                        onPressAction={(event) => {
                          const action = event.nativeEvent.event;
                          if (isRuleAction(action)) change.run({ rule, action });
                        }}
                        title={label}
                      >
                        <SettingsRow
                          accessible
                          // Named explicitly, so the menu symbol isn't read out with the row.
                          accessibilityHint={t`Change or remove this rule`}
                          accessibilityLabel={label}
                          accessibilityRole="button"
                          accessibilityState={{ disabled: pending }}
                          detail={detail}
                          dimmed={!approvalRuleApplies(mode, effect)}
                          leading={<RowTile symbol={symbol ?? RULE_SYMBOLS.tool} />}
                          title={title}
                          fixedTrailing
                          trailing={
                            <NativeSymbol
                              android="ellipsis-horizontal"
                              color={native.secondaryLabel}
                              ios="ellipsis"
                              size={20}
                              weight="semibold"
                            />
                          }
                        />
                      </RuleMenu>
                    );
                  })}
              </SettingsGroup>
            ))}
          </Reveal>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** The native menu host sizes to its content, so the row inside is given the measured card width. */
function RuleMenu({ children, ...props }: ComponentProps<typeof MenuView>) {
  const [width, setWidth] = useState<number>();
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={menuStyles.stretch}>
      <MenuView {...props} style={menuStyles.stretch}>
        <View style={[menuStyles.stretch, { width }]}>{children}</View>
      </MenuView>
    </View>
  );
}

const menuStyles = StyleSheet.create({ stretch: { alignSelf: "stretch" } });

function isRuleAction(action: string): action is RuleAction {
  return (
    action === "always_allow" ||
    action === "require_approval" ||
    action === "deny" ||
    action === "remove"
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { width: "100%", ...settingsPageContent },
    groups: { gap: 24 },
    error: {
      ...typeScale.secondary,
      ...shape.card,
      color: tokens.destructive,
      backgroundColor: tokens.card,
      padding: shape.row.paddingHorizontal,
    },
  });
}
