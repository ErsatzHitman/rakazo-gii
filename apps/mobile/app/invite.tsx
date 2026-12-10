import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { INVITED_TRIAL_WEEKS } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { ScrollView, Share, StyleSheet, Text } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { useReferral } from "../lib/billing/referral";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { native, useMobileTokens, useThemedStyles } from "../lib/native/native";

/** The invite sheet the chat's gift opens: what the friend and the owner each get, and the link. */
export default function InviteScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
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
      <NativeSymbol ios="gift" android="gift-outline" size={28} color={tokens.mutedForeground} />
      <Text accessibilityRole="header" style={styles.title}>
        {t`Give a friend ${ph({ weeks: INVITED_TRIAL_WEEKS })} weeks free`}
      </Text>
      <Text style={styles.rowText}>
        {t`You get a free month when they start their trial with a new card.`}
      </Text>
      {rewards ? <Text style={styles.rewards}>{rewards}</Text> : null}
      <NativeActionButton
        label={t`Share link`}
        onPress={() => void Share.share({ message: referral.url }).catch(() => undefined)}
      />
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: {
      width: "100%",
      maxWidth: FORM_COLUMN_WIDTH,
      alignSelf: "center",
      paddingHorizontal: 20,
      paddingTop: 28,
      paddingBottom: 24,
      gap: 16,
    },
    title: { ...typeScale.title, color: native.label },
    rowText: { ...typeScale.body, color: native.label, flexShrink: 1 },
    rewards: { ...typeScale.caption, color: native.secondaryLabel },
  });
}
