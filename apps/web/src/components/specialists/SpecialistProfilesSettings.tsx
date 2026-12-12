import { Trans, useLingui } from "@lingui/react/macro";
import type { SpecialistProfileSummary } from "@rakazo/contracts";
import { SectionHeading, Spinner } from "@rakazo/ui-web";
import { ChevronRight } from "@rakazo/ui-web/icons";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { SpecialistProfileDetail } from "./SpecialistProfileDetail";

/** The specialists the Chief of Staff reuses. It makes them itself; here a person reads and tidies them. */
export function SpecialistProfilesSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const list = useQuery(queries.specialistProfiles.list.queryOptions());
  const [openId, setOpenId] = useState<string | null>(null);

  if (openId) return <SpecialistProfileDetail id={openId} onBack={() => setOpenId(null)} />;
  if (list.isError)
    return (
      <p role="alert" className="text-body-sm text-destructive">
        {errorText(list.error, t`Could not load`)}
      </p>
    );
  if (!list.data) return <Spinner />;
  if (list.data.length === 0)
    return (
      <p className="text-body-sm text-muted-foreground">
        <Trans>No specialists yet</Trans>
      </p>
    );

  const active = list.data.filter((profile) => !profile.retiredAt);
  const retired = list.data.filter((profile) => profile.retiredAt);
  return (
    <div data-testid="specialist-profiles" className="space-y-8">
      <ProfileRows profiles={active} onOpen={setOpenId} />
      {retired.length ? (
        <section data-testid="specialist-profiles-retired">
          <SectionHeading variant="heading">
            <Trans>Retired</Trans>
          </SectionHeading>
          <ProfileRows profiles={retired} onOpen={setOpenId} />
        </section>
      ) : null}
    </div>
  );
}

function ProfileRows({
  profiles,
  onOpen,
}: {
  profiles: SpecialistProfileSummary[];
  onOpen: (id: string) => void;
}) {
  if (profiles.length === 0) return null;
  return (
    <ul className="overflow-hidden rounded-xl bg-muted/50">
      {profiles.map((profile) => (
        <li key={profile.id} className="border-t border-border first:border-t-0">
          <button
            type="button"
            data-testid="specialist-profile-row"
            className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none ${
              profile.retiredAt ? "opacity-60" : ""
            }`}
            onClick={() => onOpen(profile.id)}
          >
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block truncate text-body font-medium text-foreground">
                {profile.name}
              </span>
              <span dir="auto" className="block truncate text-body-sm text-muted-foreground">
                {profile.description}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint-foreground rtl:rotate-180" />
          </button>
        </li>
      ))}
    </ul>
  );
}
