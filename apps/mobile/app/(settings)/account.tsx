import { ph, plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BillingStatus, PlanLimits, UsageSummary } from "@rakazo/contracts";
import { hasLab, modelCreditsUsd } from "@rakazo/contracts";
import { accountDisplay, formatTimeUntil } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { typeScale } from "@rakazo/ui-tokens";
import type { Href } from "expo-router";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { AccountAvatar } from "../../components/settings/account-avatar";
import {
  ApprovalModeRow,
  ApprovalRulesRow,
} from "../../components/settings/approval-settings-rows";
import { OrganizationRowMenu } from "../../components/settings/organization-menu";
import {
  SettingsGroup,
  SettingsRow,
  useStackedSettings,
} from "../../components/settings/settings-group";
import { SpendingLimitRow, useSpendingStatus } from "../../components/settings/spending-limit-row";
import { AppMark } from "../../components/ui/app-mark";
import type { RowSymbol } from "../../components/ui/row-accessories";
import { RowIcon } from "../../components/ui/row-accessories";
import { rpc } from "../../lib/api/api";
import type { MobileMe } from "../../lib/api/mobile-types";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { signOut } from "../../lib/auth/api-auth";
import { replaceWithSignIn } from "../../lib/auth/auth-routing";
import { selfHosted, showSelfHostedSupport } from "../../lib/billing/self-hosted-support";
import { endCallBeforeSessionEnd } from "../../lib/calls/call-session";
import { dateLocaleForUi, useUiLocale } from "../../lib/i18n/i18n";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { formatUpdateLabel, getAppVersionInfo } from "../../lib/platform/app-version";
import { openWriteReview, writeReviewUrl } from "../../lib/platform/store-review";
import { openStoreListing, useStoreUpdateAvailable } from "../../lib/platform/store-update";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { useApprovalSettings } from "../../lib/settings/approval-settings";
import { openFromSettings, useRestoreSpaces } from "../../lib/settings/back-to-settings";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";
import { isSettingsLink, openFromSettingsSheet } from "../../lib/settings/settings-sheet";
import { activeOrganization, useOrganizations } from "../../lib/spaces/organizations";
import { confirmUnsentSendLoss } from "../../lib/thread/send/unsent-send-warning";

type SettingsLink = { title: string; href: Href; icon: RowSymbol };

/**
 * The settings hub: who is signed in and what they have used, then destinations grouped by how
 * often people open them, with signing out last.
 */
export default function Account() {
  useRestoreSpaces();
  const sideInsets = useSideInsets();
  const insets = useSafeAreaInsets();
  const { t } = useLingui();
  const locale = useUiLocale();
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  // The page names itself with a large title; Android's bar would repeat it (iOS hides it already).
  useScreenHeader({ title: Platform.OS === "android" ? "" : undefined });
  const [me, setMe] = useState<MobileMe | null>(null);
  const account = accountDisplay(me ?? {}, t`Your account`);
  const [signingOut, setSigningOut] = useState(false);
  // Held from the tap, so a second tap while the unsent-message check runs starts nothing.
  const signOutStarted = useRef(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  // Subscription allowances and a credit balance show only for members who have them.
  const [plans, setPlans] = useState<PlanLimits[]>([]);
  const [creditsUsd, setCreditsUsd] = useState<number | null>(null);
  const [media, setMedia] = useState<BillingStatus["media"]>();
  // Messaging appears only on servers that have a chat app connected, as on web.
  const [messagingEnabled, setMessagingEnabled] = useState(false);
  const stacked = useStackedSettings();
  const styles = useThemedStyles(createAccountStyles);
  const versionInfo = getAppVersionInfo();
  const updateLabel = formatUpdateLabel(versionInfo.update);
  const versionAccessibility = [versionInfo.nativeLabel, updateLabel].filter(Boolean).join(". ");
  const storeUpdateAvailable = useStoreUpdateAvailable();
  const approvals = useApprovalSettings(ACCOUNT_SETTINGS);
  const spending = useSpendingStatus();
  const organizations = useOrganizations().data;
  const usageFocused = focus === "usage";

  const icon = (glyph: RowSymbol) => <RowIcon ios={glyph.ios} android={glyph.android} />;
  const settingsLink = ({ title, href, icon: glyph }: SettingsLink) => (
    <SettingsRow
      key={typeof href === "string" ? href : href.pathname}
      accessibilityRole="button"
      chevron="right"
      disabled={signingOut}
      leading={icon(glyph)}
      onPress={() => {
        if (href === "/artifacts" || href === "/board") {
          openFromSettings(router, { pathname: href }, "/account");
        } else if (typeof href === "string" && isSettingsLink(href)) {
          router.push(href);
        } else {
          openFromSettingsSheet(router, href);
        }
      }}
      title={title}
    />
  );

  // Read on every visit, so a name changed on the Account page shows on return.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void bestEffort("settings.me", rpc("me")).then((next) => {
        if (active && next) setMe(next);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    void bestEffort("settings.usage", rpc("usage/summary")).then((next) => {
      if (next) setUsage(next);
    });
    void bestEffort("settings.usage-limits", rpc("usage/limits")).then((next) => {
      if (next) setPlans(next);
    });
    void bestEffort("settings.billing-status", rpc("billing/status")).then((status) => {
      if (!status) return;
      setCreditsUsd(modelCreditsUsd(status));
      setMedia(status.media);
    });
  }, []);

  // Checked on every visit, so a failed check never hides Messaging for good.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void bestEffort("settings.messaging-status", rpc("messaging/status")).then((status) => {
        if (active && status) setMessagingEnabled(status.enabled);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  const count = new Intl.NumberFormat(dateLocaleForUi(locale));
  const usd = new Intl.NumberFormat(dateLocaleForUi(locale), {
    style: "currency",
    currency: "USD",
  });
  // Only the facts that exist: a missing token total leaves its clause out instead of a stand-in.
  const tokenClause = (value: number | null | undefined) =>
    value == null ? undefined : t`${ph({ tokens: count.format(value) })} tokens`;
  const cost = (value: number | null | undefined) =>
    value == null
      ? undefined
      : value > 0 && value < 0.01
        ? `<${usd.format(0.01)}`
        : usd.format(value);
  const period = { session: t`Session`, week: t`Weekly`, month: t`Monthly` };

  const usageDetail = usage
    ? [t`${plural(usage.runs, { one: "# run", other: "# runs" })}`, tokenClause(usage.totalTokens)]
        .filter(Boolean)
        .join(", ")
    : undefined;

  const usageCard = (
    <View style={styles.usageCard}>
      <View accessible style={styles.usageLine}>
        <View style={styles.usageText}>
          <Text accessibilityRole="header" style={styles.usageTitle}>
            {t`Usage`}
          </Text>
          {usageDetail ? <Text style={styles.usageDetail}>{usageDetail}</Text> : null}
        </View>
        {cost(usage?.costUsd) ? (
          <Text style={styles.usageAmount}>{cost(usage?.costUsd)}</Text>
        ) : null}
      </View>
      {plans.map((plan) => (
        <View key={plan.credentialId} style={styles.allowance}>
          <Text style={styles.allowanceLabel}>
            {plan.label === plan.name ? plan.name : `${plan.name} · ${plan.label}`}
          </Text>
          {plan.windows.map((window) => {
            const reset = formatTimeUntil(window.resetsAt, dateLocaleForUi(locale));
            const used = Math.round(window.usedPercent);
            return (
              <UsageMeter
                key={window.period}
                title={period[window.period]}
                value={t`${ph({ used })}% used`}
                detail={reset ? t`Resets in ${ph({ reset })}` : undefined}
                percent={used}
              />
            );
          })}
        </View>
      ))}
      {creditsUsd !== null ? (
        <UsageLine title={t`Credits`} value={t`${ph({ amount: usd.format(creditsUsd) })} left`} />
      ) : null}
      {usageFocused && media ? (
        <UsageLine
          title={t`Images and video`}
          value={t`${ph({ left: usd.format(media.leftCents / 100) })} of ${ph({ limit: usd.format(media.limitCents / 100) })} left`}
        />
      ) : null}
    </View>
  );
  const usageModels =
    usageFocused && usage?.models?.length ? (
      <SettingsGroup>
        {usage.models.map((row) => (
          <SettingsRow
            key={`${row.provider}:${row.model}`}
            accessible
            title={row.model}
            detail={[
              row.provider,
              t`${plural(row.modelCalls, { one: "# call", other: "# calls" })}`,
              tokenClause(row.totalTokens),
            ]
              .filter(Boolean)
              .join(", ")}
            value={cost(row.costUsd)}
          />
        ))}
      </SettingsGroup>
    ) : null;

  async function handleSignOut() {
    if (signOutStarted.current) return;
    signOutStarted.current = true;
    if (!(await confirmUnsentSendLoss("sign-out"))) {
      signOutStarted.current = false;
      return;
    }
    setSigningOut(true);
    setSignOutError(null);
    try {
      // Hang up while the session still exists, so the server records the call's end.
      await endCallBeforeSessionEnd();
      await signOut();
      replaceWithSignIn();
    } catch (err) {
      setSignOutError(errorText(err, t`Could not sign out`));
      setSigningOut(false);
      signOutStarted.current = false;
    }
  }

  // What people change most: how the app and its assistant behave.
  const preferences: SettingsLink[] = [
    {
      title: t`General`,
      href: "/general",
      icon: { ios: "gearshape", android: "settings-outline" },
    },
    {
      title: t`Models`,
      href: "/models",
      icon: { ios: "cpu", android: "hardware-chip-outline" },
    },
    {
      title: t`Voice`,
      href: "/voice",
      icon: { ios: "waveform", android: "pulse-outline" },
    },
    {
      title: t`Memory`,
      href: "/memory",
      icon: { ios: "brain", android: "bulb-outline" },
    },
    ...(messagingEnabled
      ? [
          {
            title: t`Messaging`,
            href: "/messaging",
            icon: { ios: "message", android: "chatbubble-outline" },
          } as const,
        ]
      : []),
  ];
  // What the assistant works with.
  const shortcuts: SettingsLink[] = [
    {
      title: t`Integrations`,
      href: "/integrations",
      icon: { ios: "puzzlepiece.extension", android: "extension-puzzle-outline" },
    },
    {
      title: t`Skills`,
      href: "/skills",
      icon: { ios: "scroll", android: "document-text-outline" },
    },
    {
      title: t`Specialists`,
      href: "/specialist-profiles",
      icon: { ios: "person.2", android: "people-outline" },
    },
    {
      title: t`Artifacts`,
      href: "/artifacts",
      icon: { ios: "folder", android: "folder-outline" },
    },
    {
      title: t`Pages shared with you`,
      href: "/shared-pages",
      icon: { ios: "doc.on.doc", android: "documents-outline" },
    },
    ...(hasLab(me?.labs, "board")
      ? [
          {
            title: t`Board`,
            href: "/board",
            icon: { ios: "rectangle.split.3x1", android: "grid-outline" },
          } as const,
        ]
      : []),
  ];

  const identity = (
    <SettingsGroup>
      <SettingsRow
        key="profile"
        accessibilityRole="button"
        chevron="right"
        detail={me?.email && account.label !== me.email ? me.email : undefined}
        disabled={signingOut}
        leading={<AccountAvatar label={account.label} />}
        prominent
        title={account.label}
        onPress={() => router.push("/profile")}
      />
    </SettingsGroup>
  );

  return (
    <SafeAreaView edges={[]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={[
          styles.content,
          stacked && styles.compactContent,
          { paddingBottom: 32 + insets.bottom },
        ]}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Text accessibilityRole="header" style={styles.title}>
          {t`Settings`}
        </Text>

        {usageFocused ? (
          <>
            <View style={styles.topCluster}>
              {usageCard}
              {identity}
            </View>
            {usageModels}
          </>
        ) : (
          <View style={styles.topCluster}>
            {identity}
            {usageCard}
          </View>
        )}

        <SettingsGroup>{preferences.map(settingsLink)}</SettingsGroup>

        <SettingsGroup>{shortcuts.map(settingsLink)}</SettingsGroup>

        <SettingsGroup>
          <ApprovalModeRow
            key="approvals"
            approvals={approvals}
            disabled={signingOut}
            leading={icon({ ios: "checkmark.shield", android: "shield-checkmark-outline" })}
          />
          {approvals.ruleCount ? (
            <ApprovalRulesRow
              key="approval-rules"
              count={approvals.ruleCount}
              disabled={signingOut}
              leading={icon({ ios: "list.bullet", android: "list-outline" })}
              onPress={() => router.push("/approvals")}
            />
          ) : null}
          {settingsLink({
            title: t`Vault`,
            href: "/vault",
            icon: { ios: "key", android: "key-outline" },
          })}
          {settingsLink({
            title: t`Computers`,
            href: "/computers",
            icon: { ios: "desktopcomputer", android: "desktop-outline" },
          })}
          {me?.paymentWalletProvider
            ? settingsLink({
                title: t`Wallet`,
                href: "/wallet",
                icon: { ios: "wallet.pass", android: "wallet-outline" },
              })
            : null}
          {spending?.shown ? (
            <SpendingLimitRow
              key="spending-limit"
              status={spending}
              disabled={signingOut}
              leading={icon({ ios: "dollarsign.circle", android: "cash-outline" })}
            />
          ) : null}
        </SettingsGroup>

        <SettingsGroup>
          {organizations ? (
            <OrganizationRowMenu
              key="organization"
              list={organizations}
              onCreate={() => openFromSettingsSheet(router, "/new-organization")}
              onSettings={() => router.push("/organization")}
            >
              <SettingsRow
                accessible
                accessibilityRole="button"
                accessibilityLabel={t`Organization`}
                accessibilityValue={{ text: activeOrganization(organizations)?.name }}
                chevron="down"
                leading={icon({ ios: "building.2", android: "business-outline" })}
                title={t`Organization`}
                value={activeOrganization(organizations)?.name}
              />
            </OrganizationRowMenu>
          ) : null}
          {settingsLink({
            title: t`Spaces`,
            href: "/spaces",
            icon: { ios: "square.stack", android: "layers-outline" },
          })}
          {me?.billingEnabled
            ? settingsLink({
                title: t`Billing`,
                href: "/billing",
                icon: { ios: "creditcard", android: "card-outline" },
              })
            : null}
        </SettingsGroup>

        <SettingsGroup>
          {me?.labsAvailable?.length
            ? settingsLink({
                title: t`Labs`,
                href: "/labs",
                icon: { ios: "flask", android: "flask-outline" },
              })
            : null}
          {selfHosted() ? (
            <SettingsRow
              key="support"
              accessibilityRole="button"
              leading={icon({ ios: "heart", android: "heart-outline" })}
              title={t`Support Rakazo`}
              onPress={showSelfHostedSupport}
            />
          ) : null}
          {writeReviewUrl() ? (
            <SettingsRow
              key="rate"
              accessibilityRole="button"
              leading={icon({ ios: "star", android: "star-outline" })}
              title={t`Rate Rakazo`}
              onPress={openWriteReview}
            />
          ) : null}
        </SettingsGroup>

        <View style={styles.section}>
          <SettingsGroup>
            <SettingsRow
              key="sign-out"
              accessibilityRole="button"
              destructive
              dimmed={signingOut}
              disabled={signingOut}
              leading={
                <RowIcon
                  destructive
                  ios="rectangle.portrait.and.arrow.right"
                  android="log-out-outline"
                />
              }
              onPress={() => void handleSignOut()}
              title={t`Sign out`}
            />
          </SettingsGroup>
          {signOutError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {signOutError}
            </Text>
          ) : null}
        </View>

        <View style={styles.about}>
          <AppMark />
          {versionInfo.nativeLabel || updateLabel ? (
            <View
              accessibilityLabel={versionAccessibility}
              accessibilityRole="summary"
              style={styles.versionFooter}
            >
              {versionInfo.nativeLabel ? (
                <Text style={styles.versionLine}>{versionInfo.nativeLabel}</Text>
              ) : null}
              {updateLabel ? <Text style={styles.versionLine}>{updateLabel}</Text> : null}
            </View>
          ) : null}
          {storeUpdateAvailable ? (
            <NativeActionButton
              label={t`Update`}
              onPress={openStoreListing}
              prominence="secondary"
              size="compact"
              style={styles.updateButton}
            />
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** A fact in the usage card: a name and its value on one line. */
function UsageLine({ title, value }: { title: string; value: string }) {
  const styles = useThemedStyles(createAccountStyles);
  return (
    <View accessible style={styles.usageLine}>
      <Text style={styles.usageLabel}>{title}</Text>
      <Text style={styles.usageValue}>{value}</Text>
    </View>
  );
}

/** One allowance window: how much of it is used, as words and as a bar. */
function UsageMeter({
  title,
  value,
  detail,
  percent,
}: {
  title: string;
  value: string;
  detail?: string;
  percent: number;
}) {
  const styles = useThemedStyles(createAccountStyles);
  const filled = Math.min(Math.max(percent, 0), 100);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={title}
      accessibilityValue={{ min: 0, max: 100, now: filled, text: value }}
      style={styles.meter}
    >
      <View style={styles.usageLine}>
        <Text style={styles.usageLabel}>{title}</Text>
        <Text style={styles.usageValue}>{value}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${filled}%` }]} />
      </View>
      {detail ? <Text style={styles.meterDetail}>{detail}</Text> : null}
    </View>
  );
}

function createAccountStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    ...createSettingsPageStyles(),
    content: {
      flexGrow: 1,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 32,
      gap: 24,
    },
    title: {
      ...typeScale.display,
      color: native.label,
      paddingHorizontal: 0,
      marginBottom: -4,
    },
    topCluster: { gap: 12 },
    usageCard: {
      ...shape.card,
      backgroundColor: native.groupedCell,
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingVertical: 14,
      justifyContent: "center",
      gap: 16,
    },
    usageLine: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    usageText: { flex: 1, gap: 2 },
    usageTitle: { ...typeScale.cardTitle, color: native.label },
    usageDetail: { ...typeScale.secondary, color: native.secondaryLabel },
    usageAmount: { ...typeScale.cardTitle, color: native.label },
    usageLabel: { ...typeScale.body, color: native.label, flexShrink: 1 },
    usageValue: { ...typeScale.secondary, color: native.secondaryLabel, flexShrink: 1 },
    allowance: { gap: 12 },
    allowanceLabel: { ...typeScale.label, color: native.secondaryLabel },
    meter: { gap: 8 },
    track: {
      ...shape.pill,
      height: 6,
      overflow: "hidden",
      backgroundColor: tokens.border,
    },
    fill: { ...shape.pill, height: 6, backgroundColor: tokens.foreground },
    meterDetail: { ...typeScale.caption, color: native.secondaryLabel },
    about: {
      alignItems: "center",
      gap: 14,
      paddingTop: 4,
      paddingBottom: 22,
    },
    versionFooter: {
      alignItems: "center",
    },
    updateButton: {
      alignSelf: "center",
    },
    versionLine: {
      ...typeScale.footnote,
      color: native.secondaryLabel,
      textAlign: "center",
    },
  });
}
