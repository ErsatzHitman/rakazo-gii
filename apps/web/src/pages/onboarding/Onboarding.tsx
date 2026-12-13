import { useEffect, useId, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AccountMenu } from "../../components/account/AccountMenu";
import { PageLoading } from "../../components/PageLoading";
import { useSignOut } from "../../lib/auth/sign-out";
import type { ModelCatalogEntry } from "../../lib/models/model-auth";
import { rpc } from "../../lib/query/rpc";
import { ModelStep } from "./model-step";
import { useOnboardingModel } from "./use-onboarding-model";

export function OnboardingPage() {
  const navigate = useNavigate();
  const fieldId = useId();
  const { step: routeStep } = useParams();
  const isModelStep = routeStep === "model";
  const [opening, setOpening] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const model = useOnboardingModel({
    catalog,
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
        setCatalog(models);
        if (!isModelStep) goTo(me.needsModel ? "model" : "app");
      })
      .catch(() => {
        if (signal.aborted) return;
        if (!isModelStep) goTo("app");
      });
    return () => {
      leaving.abort();
      modelProbe.invalidate();
    };
  }, []);

  /** The Chief of Staff is ready by the time the app opens, so the last step is the app itself. */
  function goTo(next: "model" | "app") {
    if (next === "app") {
      setOpening(true);
      navigate("/app", { replace: true });
      return;
    }
    navigate("/onboarding/model", { replace: true });
  }

  if (!isModelStep || opening) return <PageLoading />;

  return (
    <div className="min-h-full bg-background px-6 py-12" data-rakazo-surface="onboarding">
      <AccountMenu signingOut={signingOut} onLogOut={() => void logOut()} />
      <div className="mx-auto w-full max-w-[560px]">
        <ModelStep model={model} fieldId={fieldId} />
      </div>
    </div>
  );
}
