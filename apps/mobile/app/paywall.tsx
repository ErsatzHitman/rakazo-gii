import { MenuView } from "@expo/ui/community/menu";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BillingStatus, ByokInterval } from "@rakazo/contracts";
import {
  AI_PRIVACY_URL,
  DEFAULT_MONTHLY_CREDIT_AMOUNT,
  MODEL_CREDIT_AMOUNTS,
  ModelCreditAmountSchema,
  paymentOverdue,
  SELF_HOST_URL,
} from "@rakazo/contracts";
import { canDeleteOrganization } from "@rakazo/core";
import { writeSaved } from "@rakazo/core/query";
import { formatBillingAmount } from "@rakazo/i18n/billing";
import { botColors, typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BotAvatar } from "../components/bots/bot-avatar";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { glassFallbackStyle } from "../components/native/glass-surface-style";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSegmentedControl } from "../components/native/native-segmented-control";
import { NativeSymbol } from "../components/native/native-symbol";
import { useAccountDeletion } from "../components/settings/account-deletion";
import { ErrorState, LoadingState } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { floatingShadow } from "../lib/appearance/elevation";
import { dimOnPress } from "../lib/appearance/press";
import { iconSize, shape } from "../lib/appearance/shape";
import { signOut } from "../lib/auth/api-auth";
import { replaceWithSignIn } from "../lib/auth/auth-routing";
import type { Plan } from "../lib/billing/billing";
import {
  currentPlan,
  openBillingPage,
  ownKeyOffer,
  planEndsAt,
  purchaseCompleted,
  setPaywallShown,
  subscribedPlan,
} from "../lib/billing/billing";
import { endCallBeforeSessionEnd } from "../lib/calls/call-session";
import { useDateLocale } from "../lib/i18n/i18n";
import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";
import { useContentBottomInset } from "../lib/layout/content-bottom-inset";
import { useMobileTokens, useResolvedAppearance } from "../lib/native/native";
import { openExternalUrl } from "../lib/platform/open-url";
import { formRead, queryClient, rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import {
  activeOrganization,
  organizationSwitchActions,
  useOrganizations,
} from "../lib/spaces/organizations";
import { useOrganizationMenuAction } from "../lib/spaces/use-organization-menu-action";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

type Amount = (typeof MODEL_CREDIT_AMOUNTS)[number];
type SymbolName = ComponentProps<typeof NativeSymbol>["android"];

const TERMS_URL = "https://rakazo.com/terms/";

// Bots carry the app's only colour, so the paywall's colour is a small crew of them.
const CREW = [
  { color: botColors[4], shape: 1, size: 40 },
  { color: botColors[0], shape: 3, size: 52 },
  { color: botColors[1], shape: 0, size: 64 },
  { color: botColors[3], shape: 2, size: 52 },
  { color: botColors[6], shape: 4, size: 40 },
];

/**
 * The plan choice. Shown over the app until the organization can run bots, and from Billing
 * (`?dismissible=1`) to pick a plan without leaving what was open.
 */
export default function Paywall() {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  const insets = useSafeAreaInsets();
  const contentBottomInset = useContentBottomInset();
  const router = useRouter();
  const dismissible = useLocalSearchParams<{ dismissible?: string }>().dismissible === "1";
  const [plan, setPlan] = useState<Plan>("byok");
  const [amount, setAmount] = useState<Amount>(DEFAULT_MONTHLY_CREDIT_AMOUNT);
  const [interval, setByokInterval] = useState<ByokInterval>("month");
  const leaving = useRef(false);
  const deletion = useAccountDeletion();
  const organizations = useOrganizations(!dismissible).data;
  const organizationAction = useOrganizationMenuAction(organizations);
  const active = activeOrganization(organizations);
  const deletableOrganization =
    active && canDeleteOrganization(organizations?.organizations ?? [], active) ? active : null;

  useEffect(() => {
    if (deletion.error) Alert.alert(deletion.error);
  }, [deletion.error]);
  const [started, setStarted] = useState<Plan | null>(null);
  const planPicked = useRef(false);

  useEffect(() => {
    setPaywallShown(true);
    return () => setPaywallShown(false);
  }, []);

  // Android's back button would otherwise leave the paywall for an app that cannot run.
  useEffect(() => {
    if (dismissible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [dismissible]);

  // Older binaries finish checkout in Safari, so this reads again when the app comes back.
  const statusRead = formRead(rpcQuery("billing/status"));
  const statusQuery = useScreenQuery(statusRead);
  const status = (statusQuery.isFetchedAfterMount && statusQuery.data) || null;
  const loadFailed = Boolean(statusQuery.error) && !statusQuery.isFetching;
  const { refetch } = statusQuery;
  const load = () => void refetch();
  useEffect(() => {
    if (!status) return;
    // Changing plans from Billing starts on the plan the organization is not on yet.
    if (!planPicked.current) {
      planPicked.current = true;
      if (
        dismissible &&
        currentPlan(status) === "byok" &&
        !status.byokFreeUntil &&
        status.creditPurchasesEnabled !== false
      )
        setPlan("credits");
    }
    // Only the required paywall gives way once access lands (e.g. a Safari checkout);
    // from Billing, an organization that already has access is here to change plans.
    if (status.access && !dismissible)
      setStarted((current) => current ?? (status.funding === "credits" ? "credits" : "byok"));
  }, [status, dismissible]);

  const checkout = useSave({
    save: async (
      input: { before: BillingStatus; plan: Plan; amount: Amount; interval: ByokInterval },
      send,
    ) => {
      const { before, plan, amount, interval } = input;
      const { url } =
        plan === "credits"
          ? await send("billing/purchaseCredits", {
              amountCents: amount,
              monthly: true,
              client: "mobile",
            })
          : before.byokFreeUntil
            ? await send("billing/checkout", { client: "mobile", interval })
            : await send("billing/selectFunding", { funding: "byok", client: "mobile", interval });
      const next = url
        ? await openBillingPage(url, send)
        : await send("billing/refresh", undefined);
      await writeSaved(queryClient, statusRead.queryKey, () => next);
      return next;
    },
    onSaved: (next, input) => {
      if (purchaseCompleted(input.before, next)) setStarted(input.plan);
    },
    onFailed: (err) => Alert.alert(errorText(err, t`Could not open billing`)),
  });
  const pending = checkout.pending;
  const portal = useSave({
    save: async (_, send) => {
      const { url } = await send("billing/portal", { client: "mobile" });
      const next = await openBillingPage(url, send);
      await writeSaved(queryClient, statusRead.queryKey, () => next);
      return next;
    },
    onFailed: (err) => Alert.alert(errorText(err, t`Could not open billing`)),
  });

  function choose() {
    if (status) checkout.run({ before: status, plan, amount, interval });
  }

  async function leave() {
    // Held from the tap, so a second tap while the unsent-message check runs starts nothing.
    if (leaving.current) return;
    leaving.current = true;
    try {
      if (!(await confirmUnsentSendLoss("sign-out"))) return;
      // Hang up while the session still exists, so the server records the call's end.
      await endCallBeforeSessionEnd();
      await signOut();
      replaceWithSignIn();
    } catch (err) {
      Alert.alert(errorText(err, t`Could not sign out`));
    } finally {
      leaving.current = false;
    }
  }

  const topBar = (
    // A solid row, so scrolled content never slides under the status bar or this action.
    <View
      style={[
        styles.topBar,
        { paddingTop: insets.top, height: insets.top + 52, backgroundColor: tokens.background },
      ]}
    >
      {dismissible ? (
        <GlassIconButton
          accessibilityLabel={t`Close`}
          ios="xmark"
          android="close"
          onPress={() => router.back()}
        />
      ) : (
        <MenuView
          actions={[
            ...organizationSwitchActions(organizations),
            ...(deletableOrganization
              ? [
                  {
                    id: "delete-organization",
                    title: t`Delete organization`,
                    attributes: { destructive: true },
                  },
                ]
              : []),
            { id: "sign-out", title: t`Sign out` },
            { id: "delete", title: t`Delete account` },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (pending || deletion.pending) return;
            if (nativeEvent.event === "delete") void deletion.request();
            else if (nativeEvent.event === "delete-organization")
              router.push("/organization?delete=1");
            else if (nativeEvent.event === "sign-out") void leave();
            else organizationAction(nativeEvent.event);
          }}
          // The 44-point target reaches 2 points past the bar's inset so the icon stays put; the
          // menu host drops its child's margin, so the offset sits on the host.
          style={{ marginEnd: -2 }}
        >
          <View
            accessible
            accessibilityLabel={t`Account`}
            accessibilityRole="button"
            style={[styles.account, glassFallbackStyle(tokens), floatingShadow(appearance)]}
          >
            <NativeSymbol
              ios="person"
              android="person-outline"
              size={iconSize.circle}
              color={tokens.foreground}
            />
          </View>
        </MenuView>
      )}
      {deletion.dialog}
    </View>
  );

  if (!status) {
    return (
      <View style={[styles.screen, { backgroundColor: tokens.background }]}>
        {topBar}
        {loadFailed ? (
          <ErrorState message={t`Could not load billing`} onRetry={load} />
        ) : (
          <LoadingState />
        )}
      </View>
    );
  }

  if (started) {
    const endsAt = planEndsAt(status);
    const freeUntil = endsAt
      ? new Date(endsAt).toLocaleDateString(dateLocale, { month: "long", day: "numeric" })
      : null;
    return (
      <View
        style={[
          styles.screen,
          styles.center,
          {
            backgroundColor: tokens.background,
            paddingBottom: contentBottomInset + 16,
          },
        ]}
      >
        <View style={styles.done}>
          <View style={[styles.doneMark, { backgroundColor: tokens.muted }]}>
            <NativeSymbol ios="checkmark" android="checkmark" size={32} color={tokens.success} />
          </View>
          <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
            {status.state === "trialing" ? t`Your free trial has started` : t`You're all set`}
          </Text>
          {status.state === "trialing" && freeUntil ? (
            <Text style={[styles.lead, { color: tokens.mutedForeground }]}>
              {t`Free until ${ph({ date: freeUntil })}`}
            </Text>
          ) : null}
        </View>
        <View style={styles.footer}>
          <NativeActionButton
            label={started === "byok" ? t`Connect your AI` : t`Start using Rakazo`}
            onPress={() => {
              router.back();
              if (started === "byok") router.push("/models");
            }}
          />
        </View>
      </View>
    );
  }

  // A new plan would bill beside the overdue one, so only the billing portal is offered.
  if (paymentOverdue(status) && !dismissible) {
    return (
      <View
        style={[
          styles.screen,
          { backgroundColor: tokens.background, paddingBottom: contentBottomInset + 16 },
        ]}
      >
        {topBar}
        <View style={styles.done}>
          <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
            {t`Payment failed`}
          </Text>
        </View>
        {status.canManage ? (
          <View style={styles.footer}>
            <NativeActionButton
              label={t`Manage billing`}
              busy={portal.pending}
              onPress={() => portal.run()}
            />
          </View>
        ) : null}
      </View>
    );
  }

  const offer = ownKeyOffer(status);
  // From Billing, the plan already paid for is marked and cannot be bought again.
  const subscribed = dismissible ? subscribedPlan(status) : null;
  const annualCents = status.byokPriceCents ? status.byokAnnualPriceCents : null;
  const yearly = interval === "year" && annualCents;
  const usd = (cents: number) => formatBillingAmount(cents, "usd", dateLocale);
  const monthlyPrice = status.byokPriceCents ? usd(status.byokPriceCents) : null;
  const annualMonthlyPrice = annualCents ? usd(Math.round(annualCents / 12)) : null;
  // What the chosen plan bills each period, as the terms and trial timeline state it.
  const ownKeyPrice = yearly ? usd(yearly) : monthlyPrice;
  const creditPrice = usd(amount);
  const features: { label: string; ios: string; android: SymbolName }[] = [
    {
      label: t`Bots with their own computer`,
      ios: "desktopcomputer",
      android: "desktop-outline",
    },
    {
      label: t`Routines that run while you're away`,
      ios: "clock.arrow.circlepath",
      android: "time-outline",
    },
    {
      label: t`Web, desktop and mobile apps`,
      ios: "iphone",
      android: "phone-portrait-outline",
    },
  ];
  const cta =
    plan === "credits" || offer === "subscribe"
      ? t`Subscribe`
      : offer === "trial"
        ? t`Start free trial`
        : t`Continue`;
  const terms =
    plan === "credits"
      ? t`${ph({ price: creditPrice })} / month. Cancel anytime.`
      : offer === "trial" && ownKeyPrice
        ? yearly
          ? t`${ph({ days: status.trialDays })} days free, then ${ph({ price: ownKeyPrice })} / year. Cancel anytime.`
          : t`${ph({ days: status.trialDays })} days free, then ${ph({ price: ownKeyPrice })} / month. Cancel anytime.`
        : ownKeyPrice
          ? yearly
            ? t`${ph({ price: ownKeyPrice })} / year. Cancel anytime.`
            : t`${ph({ price: ownKeyPrice })} / month. Cancel anytime.`
          : null;

  return (
    <View style={[styles.screen, { backgroundColor: tokens.background }]}>
      {topBar}
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="never">
        <View style={styles.hero}>
          <View
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.crew}
          >
            {CREW.map((bot, index) => (
              <View
                key={bot.color}
                style={[styles.crewBot, { zIndex: index === 2 ? 2 : index % 2 }]}
              >
                <BotAvatar
                  color={`${bot.color}::shape_${bot.shape}`}
                  size={bot.size}
                  motion={index === 2 ? "live" : "static"}
                />
              </View>
            ))}
          </View>
          <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
            {t`Put your bots to work`}
          </Text>
          {status.freePeriodEnded ? (
            <>
              <Text style={[styles.lead, { color: tokens.mutedForeground }]}>
                {t`Thanks for being an early user. Running Rakazo in the cloud has real costs, so it's now paid. It's still free if you self-host.`}
              </Text>
              <LegalLink label={t`Self-hosting guide`} url={SELF_HOST_URL} />
            </>
          ) : null}
        </View>
        <View style={styles.features}>
          {features.map((feature) => (
            <View key={feature.label} style={styles.feature}>
              <View style={[styles.featureIcon, { backgroundColor: tokens.muted }]}>
                <NativeSymbol
                  ios={feature.ios}
                  android={feature.android}
                  size={iconSize.row}
                  color={tokens.foreground}
                />
              </View>
              <Text style={[styles.featureLabel, { color: tokens.foreground }]}>
                {feature.label}
              </Text>
            </View>
          ))}
        </View>
        <View accessibilityRole="radiogroup" style={styles.plans}>
          <PlanCard
            selected={plan === "byok"}
            onPress={() => setPlan("byok")}
            title={t`Your subscription or API key`}
            price={
              monthlyPrice
                ? t`${ph({ price: yearly && annualMonthlyPrice ? annualMonthlyPrice : monthlyPrice })} / month`
                : t`Free`
            }
            accessory={
              monthlyPrice && annualCents && status.byokPriceCents ? (
                <NativeSegmentedControl
                  accessibilityLabel={t`Billing period`}
                  value={interval}
                  onChange={(next) => {
                    setByokInterval(next);
                    setPlan("byok");
                  }}
                  options={[
                    { value: "month", label: t`Monthly` },
                    {
                      value: "year",
                      label: t`Yearly −${ph({ percent: Math.round((1 - annualCents / (status.byokPriceCents * 12)) * 100) })}%`,
                    },
                  ]}
                />
              ) : undefined
            }
            detail={t`Works with your ChatGPT or Claude plan.`}
            badge={
              subscribed === "byok"
                ? t`Current plan`
                : offer === "trial"
                  ? t`${ph({ days: status.trialDays })} days free`
                  : undefined
            }
          />
          {status.creditPurchasesEnabled === false ? null : (
            <PlanCard
              selected={plan === "credits"}
              onPress={() => setPlan("credits")}
              title={t`Credits`}
              badge={subscribed === "credits" ? t`Current plan` : undefined}
              price={{
                label: t`${ph({ price: creditPrice })} / month`,
                control: (
                  <MenuView
                    actions={MODEL_CREDIT_AMOUNTS.map((value) => ({
                      id: String(value),
                      title: t`${ph({ price: usd(value) })} / month`,
                      state: amount === value ? ("on" as const) : ("off" as const),
                    }))}
                    onPressAction={({ nativeEvent }) => {
                      setAmount(ModelCreditAmountSchema.parse(Number(nativeEvent.event)));
                      setPlan("credits");
                    }}
                  >
                    <View
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={t`${ph({ price: creditPrice })} / month`}
                      style={styles.amount}
                    >
                      <Text style={[styles.price, { color: tokens.foreground }]}>
                        {t`${ph({ price: creditPrice })} / month`}
                      </Text>
                      <NativeSymbol
                        ios="chevron.up.chevron.down"
                        android="chevron-expand"
                        size={12}
                        color={tokens.mutedForeground}
                      />
                    </View>
                  </MenuView>
                ),
              }}
              detail={t`All ${ph({ price: creditPrice })} goes to model usage.`}
            />
          )}
        </View>
        {plan === "byok" && offer === "trial" && ownKeyPrice ? (
          <View style={styles.timeline}>
            <TimelineStep
              ios="lock.open.fill"
              android="lock-open"
              title={t`Today`}
              detail={t`Full access, nothing to pay`}
              current
              connected
            />
            <TimelineStep
              ios="creditcard.fill"
              android="card"
              title={t`Day ${ph({ days: status.trialDays })}`}
              detail={
                yearly
                  ? t`${ph({ price: ownKeyPrice })} / year begins`
                  : t`${ph({ price: ownKeyPrice })} / month begins`
              }
            />
          </View>
        ) : null}
      </ScrollView>
      <View
        style={[
          styles.stickyFooter,
          { backgroundColor: tokens.background, paddingBottom: contentBottomInset + 8 },
        ]}
      >
        <View style={styles.footer}>
          {status.canManage ? (
            <>
              <NativeActionButton
                label={cta}
                busy={pending}
                disabled={plan === subscribed}
                onPress={choose}
              />
              {terms && plan !== subscribed ? (
                <Text style={[styles.terms, { color: tokens.mutedForeground }]}>{terms}</Text>
              ) : null}
            </>
          ) : (
            <Text style={[styles.terms, { color: tokens.mutedForeground }]}>
              {t`Only the owner of this account can choose a plan.`}
            </Text>
          )}
          <View style={styles.legal}>
            <LegalLink label={t`Terms`} url={TERMS_URL} />
            <LegalLink label={t`Privacy`} url={AI_PRIVACY_URL} />
          </View>
        </View>
      </View>
    </View>
  );
}

function PlanCard({
  selected,
  onPress,
  title,
  price,
  detail,
  badge,
  accessory,
}: {
  selected: boolean;
  onPress: () => void;
  title: string;
  /** Text, or a control that picks it with its text as the label read for the plan. */
  price: string | { label: string; control: ReactNode };
  detail: string;
  badge?: string;
  accessory?: ReactNode;
}) {
  const tokens = useMobileTokens();
  return (
    <View
      style={[
        styles.plan,
        // The ring's width is always held, so choosing a plan never shifts its content.
        { backgroundColor: tokens.card, borderColor: selected ? tokens.primary : "transparent" },
      ]}
    >
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={[title, typeof price === "string" ? price : price.label, badge, detail]
          .filter(Boolean)
          .join(", ")}
        onPress={onPress}
        style={dimOnPress(styles.planPress)}
      >
        <View style={styles.planHeader}>
          <NativeSymbol
            ios={selected ? "checkmark.circle.fill" : "circle"}
            android={selected ? "checkmark-circle" : "ellipse-outline"}
            size={iconSize.row}
            color={selected ? tokens.primary : tokens.faintForeground}
          />
          <Text style={[styles.planTitle, { color: tokens.foreground }]}>{title}</Text>
        </View>
        <View style={styles.planBody}>
          <View style={styles.priceRow}>
            {typeof price === "string" ? (
              <Text style={[styles.price, { color: tokens.foreground }]}>{price}</Text>
            ) : null}
            {badge ? (
              <View style={[styles.badge, { backgroundColor: tokens.primary }]}>
                <Text style={[styles.badgeLabel, { color: tokens.primaryForeground }]}>
                  {badge}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.planDetail, { color: tokens.mutedForeground }]}>{detail}</Text>
        </View>
      </Pressable>
      {/* Controls sit outside the radio, so VoiceOver can reach each one. */}
      {typeof price === "string" ? null : <View style={styles.planAccessory}>{price.control}</View>}
      {accessory ? <View style={styles.planAccessory}>{accessory}</View> : null}
    </View>
  );
}

function TimelineStep({
  ios,
  android,
  title,
  detail,
  current = false,
  connected = false,
}: {
  ios: string;
  android: SymbolName;
  title: string;
  detail: string;
  /** Today's step is ink; a later one sits in the muted fill. */
  current?: boolean;
  connected?: boolean;
}) {
  const tokens = useMobileTokens();
  return (
    <View style={styles.step}>
      <View style={styles.stepRail}>
        <View
          style={[styles.stepIcon, { backgroundColor: current ? tokens.primary : tokens.muted }]}
        >
          <NativeSymbol
            ios={ios}
            android={android}
            size={14}
            color={current ? tokens.primaryForeground : tokens.foreground}
          />
        </View>
        {connected ? <View style={[styles.stepLine, { backgroundColor: tokens.border }]} /> : null}
      </View>
      <View style={styles.stepText}>
        <Text style={[styles.stepTitle, { color: tokens.foreground }]}>{title}</Text>
        <Text style={[styles.planDetail, { color: tokens.mutedForeground }]}>{detail}</Text>
      </View>
    </View>
  );
}

function LegalLink({ label, url }: { label: string; url: string }) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={8}
      onPress={() => void openExternalUrl(url)}
      style={dimOnPress()}
    >
      <Text style={[styles.legalLabel, { color: tokens.mutedForeground }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  topBar: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingHorizontal: 16,
  },
  account: { ...shape.circle, alignItems: "center", justifyContent: "center" },
  content: {
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
    gap: 28,
  },
  hero: { alignItems: "center", gap: 14 },
  title: { ...typeScale.display, textAlign: "center" },
  lead: { ...typeScale.secondary, textAlign: "center" },
  features: { gap: 14, paddingHorizontal: 4 },
  feature: { flexDirection: "row", alignItems: "center", gap: 14 },
  crew: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
    height: 68,
    marginBottom: 6,
  },
  crewBot: { marginHorizontal: -5 },
  featureIcon: { ...shape.tile, alignItems: "center", justifyContent: "center" },
  featureLabel: { ...typeScale.body, flex: 1 },
  plans: { gap: 12 },
  plan: { ...shape.card, borderWidth: 2, padding: 16, gap: 10 },
  planHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  planTitle: { ...typeScale.cardTitle, flex: 1 },
  planBody: { paddingStart: 32, gap: 2 },
  planPress: { gap: 8 },
  planAccessory: { marginTop: 4, marginStart: 32 },
  price: { ...typeScale.headline },
  planDetail: typeScale.secondary,
  amount: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  priceRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  badge: { ...shape.pill, paddingHorizontal: 10, paddingVertical: 3 },
  badgeLabel: typeScale.label,
  timeline: { paddingHorizontal: 4 },
  step: { flexDirection: "row", gap: 14 },
  stepRail: { alignItems: "center", width: 32 },
  stepIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  stepLine: { width: 2, flex: 1, minHeight: 18, marginVertical: 4 },
  stepText: { flex: 1, gap: 2, paddingTop: 5, paddingBottom: 18 },
  stepTitle: typeScale.cardTitle,
  footer: {
    gap: 12,
    width: "100%",
    maxWidth: FORM_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: 20,
  },
  stickyFooter: { paddingTop: 12 },
  terms: { ...typeScale.caption, textAlign: "center" },
  legal: { flexDirection: "row", justifyContent: "center", gap: 24 },
  legalLabel: { ...typeScale.footnote, textDecorationLine: "underline" },
  done: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, paddingHorizontal: 32 },
  doneMark: { ...shape.circleLarge, alignItems: "center", justifyContent: "center" },
});
