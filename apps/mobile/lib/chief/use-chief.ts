import { useLingui } from "@lingui/react/macro";
import { isRetryableError, reportUiLocale } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { currentApiBase, rpc, selectedSpaceId } from "../api/api";
import { selectInitialSpace } from "../api/api-server";
import type { MobileBot, MobileMe, MobileSpace } from "../api/mobile-types";
import { currentSessionGeneration } from "../api/session";
import type { LoadFailureKind } from "../api/user-error";
import { errorText, loadFailureKind } from "../api/user-error";
import { isPaywallShown } from "../billing/billing";
import { forgetReferrals, rememberReferral } from "../billing/referral";
import { checkDeviceTimezone } from "../i18n/device-timezone";
import { getActiveUiLocale } from "../i18n/i18n";
import { appBadgeGeneration } from "../notifications/app-badge";
import { ensureOrganizations } from "../spaces/organizations";
import { saveChief } from "../thread/saved-chats";
import { askChief, needsChief } from "./first-chief";
import { retainValue } from "./retain-value";

/** The account this launch has saved its language to (see the load). */
let localeReportedFor: string | null = null;

type ChiefMe = Pick<MobileMe, "userId" | "spaceId" | "name"> &
  Partial<Pick<MobileMe, "botAvatarSet">>;

/**
 * The Space's Chief of Staff, the Spaces to switch between, and the account, with the load that
 * fetches them. The load also keeps what the app needs once per launch: the selected Space, the
 * referral and paywall, the saved language and timezone, and the app icon's unread count.
 */
export function useChief() {
  const { t } = useLingui();
  const router = useRouter();
  const [chief, setChief] = useState<MobileBot | null>(null);
  const [spaces, setSpaces] = useState<MobileSpace[]>([]);
  const [me, setMe] = useState<ChiefMe | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailure, setLoadFailure] = useState<{ kind: LoadFailureKind; message: string } | null>(
    null,
  );
  const [refreshing, setRefreshing] = useState(false);
  // While the server makes the Chief of Staff, there is nothing to open yet.
  const [creatingChief, setCreatingChief] = useState(false);
  const [badgeLoad, setBadgeLoad] = useState<{ generation: number } | null>(null);
  const requestId = useRef(0);
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const badgeGeneration = appBadgeGeneration();
    const request = ++requestId.current;
    const apiBase = currentApiBase();
    const generation = currentSessionGeneration();
    const stale = () =>
      request !== requestId.current ||
      generation !== currentSessionGeneration() ||
      apiBase !== currentApiBase();
    setLoading(true);
    try {
      const [navigation, nextMe] = await Promise.all([rpc("spaces/list"), rpc("me")]);
      if (stale()) return;
      if (!(await selectInitialSpace(nextMe.spaceId))) {
        throw new Error(t`Could not save the default space`);
      }
      if (stale()) return;
      if (!nextMe.billingEnabled) forgetReferrals();
      else {
        // Filed under the Space it was fetched for, so a late answer never shows in another.
        const spaceId = selectedSpaceId();
        void bestEffort(
          "read the billing status",
          rpc("billing/status").then((billing) => {
            // Only while this session is still the live one: a reply after sign-out must not
            // restore the previous owner's link.
            if (stale()) return;
            rememberReferral(spaceId, billing.referral);
            if (billing.funding !== undefined && !billing.access && !isPaywallShown())
              router.push("/paywall");
          }),
        );
      }
      const nextChief = navigation.current.bots[0] ?? null;
      setChief((current) => (nextChief ? retainValue(current, nextChief) : null));
      setSpaces((current) => retainValue(current, navigation.spaces));
      setMe((current) => retainValue(current, nextMe));
      // Emails follow the app's language, so the account keeps the one this app runs in. Once
      // per account and launch: reloads must not undo a language picked on another device since.
      // A server that predates it leaves `locale` out.
      if (localeReportedFor !== nextMe.userId && nextMe.locale !== undefined) {
        localeReportedFor = nextMe.userId;
        if (nextMe.locale !== getActiveUiLocale()) {
          void bestEffort(
            "save the app language",
            reportUiLocale(getActiveUiLocale, (locale) => rpc("preferences/update", { locale })),
          );
        }
      }
      void bestEffort(
        "check the device timezone",
        checkDeviceTimezone(
          nextMe.userId,
          nextMe.timezone,
          () => generation === currentSessionGeneration() && apiBase === currentApiBase(),
        ),
      );
      loaded.current = true;
      void ensureOrganizations();
      setBadgeLoad({ generation: badgeGeneration });
      setLoadFailure(null);
      if (needsChief(navigation)) {
        setCreatingChief(true);
        void askChief(`${apiBase}:${generation}:${nextMe.userId}:${navigation.current.id}`, () =>
          rpc("onboarding/firstBot"),
        )
          .then(async (botId) => {
            if (botId && !stale()) await load();
          })
          .finally(() => setCreatingChief(false));
      }
      if (nextChief) {
        saveChief(
          {
            apiBase,
            userId: nextMe.userId,
            spaceId: navigation.current.id,
            sessionGeneration: generation,
            selectionId: selectedSpaceId(),
          },
          nextChief,
          nextMe,
        );
      }
      return true;
    } catch (err) {
      if (stale()) return;
      setLoadFailure({
        kind: loadFailureKind(err),
        message: errorText(err),
      });
      // False when the server refused rather than failed: asking again only polls it.
      return isRetryableError(err);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  return {
    chief,
    setChief,
    spaces,
    me,
    setMe,
    loading,
    refreshing,
    loadFailure,
    creatingChief,
    badgeLoad,
    requestId,
    loaded,
    load,
    refresh,
  };
}
