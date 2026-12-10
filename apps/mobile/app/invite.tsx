import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { DEFAULT_NEW_BOT_AVATAR_SET, INVITED_TRIAL_WEEKS } from "@rakazo/contracts";
import { INVITE_AVATAR_COLORS } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { NativeActionButton } from "../components/native/native-action-button";
import { RowTile } from "../components/ui/row-accessories";
import { mobileTokens } from "../lib/appearance/appearance";
import { shape } from "../lib/appearance/shape";
import { useReferral } from "../lib/billing/referral";
import { native, useThemedStyles } from "../lib/native/native";

const AVATAR_SIZES = [44, 52, 64, 52, 44];

/** The invite sheet the chat's gift opens: what the friend and the owner each get, and the link. */
export default function InviteScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const referral = useReferral();

  useEffect(() => {
    if (!referral && router.canGoBack()) router.back();
  }, [referral, router]);
  if (!referral) return null;

  const rewards =
    referral.rewards === 0
      ? null
      : referral.rewards === 1
        ? t`1 free month earned`
        : t`${ph({ count: referral.rewards })} free months earned`;
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <View
        style={styles.avatars}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {AVATAR_SIZES.map((size, index) => (
          <BotAvatar
            key={INVITE_AVATAR_COLORS[index]}
            color={INVITE_AVATAR_COLORS[index]!}
            identity={`invite-${index}`}
            avatarSet={DEFAULT_NEW_BOT_AVATAR_SET}
            size={size}
          />
        ))}
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        {t`Give a friend ${ph({ weeks: INVITED_TRIAL_WEEKS })} weeks free`}
      </Text>
      <View style={styles.rows}>
        <View style={styles.row}>
          <RowTile symbol={{ ios: "gift", android: "gift-outline" }} />
          <Text style={styles.rowText}>
            {t`They get ${ph({ weeks: INVITED_TRIAL_WEEKS })} weeks free.`}
          </Text>
        </View>
        <View style={styles.row}>
          <RowTile symbol={{ ios: "calendar.badge.plus", android: "calendar-outline" }} />
          <Text style={styles.rowText}>
            {t`You get a free month when they start their trial with a new card.`}
          </Text>
        </View>
      </View>
      <View style={styles.footer}>
        {rewards ? (
          <View style={styles.rewards}>
            <Text style={styles.rewardsLabel}>{rewards}</Text>
          </View>
        ) : null}
        <NativeActionButton
          label={t`Share link`}
          onPress={() => void Share.share({ message: referral.url }).catch(() => undefined)}
        />
      </View>
    </ScrollView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24, gap: 28 },
    avatars: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
    title: { ...typeScale.display, color: native.label, textAlign: "center" },
    rows: { ...shape.card, backgroundColor: tokens.card, padding: 16, gap: 16 },
    row: { flexDirection: "row", alignItems: "center", gap: 14 },
    rowText: { ...typeScale.body, color: native.label, flexShrink: 1 },
    footer: { marginTop: "auto", gap: 16 },
    rewards: {
      ...shape.pill,
      alignSelf: "center",
      paddingHorizontal: 12,
      paddingVertical: 4,
      backgroundColor: tokens.muted,
    },
    rewardsLabel: { ...typeScale.label, color: native.secondaryLabel },
  });
}
