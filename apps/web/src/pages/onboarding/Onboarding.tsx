import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AccountMenu } from "../../components/account/AccountMenu";
import { SignupSurvey } from "../../components/account/SignupSurvey";
import { PageLoading } from "../../components/PageLoading";
import { useSignOut } from "../../lib/auth/sign-out";
import { linkedPlanSearch } from "../../lib/billing/plan-selection";
import type { ModelCatalogEntry } from "../../lib/models/model-auth";
import { rpc } from "../../lib/query/rpc";
import { ModelStep } from "./model-step";
import { useOnboardingModel } from "./use-onboarding-model";

export function OnboardingPage() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const currentSearch = useRef(search);
  // Step reads can finish after the user dismisses the plans dialog.
  useLayoutEffect(() => {
    currentSearch.current = search;
  }, [search]);
  const fieldId = useId();
  const { step: routeStep } = useParams();
  const linkedStep = routeStep === "survey" || routeStep === "model" ? routeStep : undefined;
  const [opening, setOpening] = useState(false);
  const [surveyDone, setSurveyDone] = useState(false);
  const step = opening || surveyDone ? "loading" : (linkedStep ?? "loading");
  const [billingEnabled, setBillingEnabled] = useState(false);
  const [afterSurvey, setAfterSurvey] = useState<"model" | "app" | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const model = useOnboardingModel({
    catalog,
    billingEnabled,
    onConnected: () => goTo("app"),
  });
  const { modelProbe, setError } = model;
  const { signingOut, logOut } = useSignOut("/sign-in", setError);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    void Promise.all([
      rpc.me(undefined, { signal }),
      rpc.models.list(undefined, { signal }).catch(() => []),
    ])
      .then(([me, models]) => {
        if (signal.aborted) return;
        setBillingEnabled(me.billingEnabled);
        setCatalog(models);
        const next = me.needsModel ? "model" : "app";
        setAfterSurvey(next);
        if (!linkedStep) goTo(me.needsSignupSurvey ? "survey" : next);
      })
      .catch(() => {
        if (signal.aborted) return;
        setAfterSurvey("app");
        if (!linkedStep) goTo("app");
      });
    return () => {
      leaving.abort();
      modelProbe.invalidate();
    };
  }, []);

  useEffect(() => {
    if (!surveyDone || !afterSurvey) return;
    setSurveyDone(false);
    goTo(afterSurvey);
  }, [surveyDone, afterSurvey]);

  /** The Chief of Staff is ready by the time the app opens, so the last step is the app itself. */
  function goTo(next: "survey" | "model" | "app") {
    if (next === "app") {
      setOpening(true);
      navigate({ pathname: "/app", search: linkedPlanSearch(currentSearch.current) });
      return;
    }
    navigate(
      { pathname: `/onboarding/${next}`, search: linkedPlanSearch(currentSearch.current) },
      { replace: true },
    );
  }

  if (step === "loading") return <PageLoading />;

  return (
    <div className="min-h-full bg-background px-6 py-12" data-rakazo-surface="onboarding">
      <AccountMenu signingOut={signingOut} onLogOut={() => void logOut()} />
      <div className="mx-auto w-full max-w-[560px]">
        {step === "survey" ? <SignupSurvey onDone={() => setSurveyDone(true)} /> : null}
        {step === "model" ? <ModelStep model={model} fieldId={fieldId} /> : null}
      </div>
    </div>
  );
}
