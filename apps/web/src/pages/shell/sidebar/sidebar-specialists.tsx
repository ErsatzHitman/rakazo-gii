import { Trans } from "@lingui/react/macro";
import type { Specialist } from "@rakazo/contracts";
import { SectionHeading } from "@rakazo/ui-web";
import { specialistStatusClass } from "../specialists/specialist-status";
import { useSpecialistStatusWord } from "../specialists/use-specialist-status-word";
import { useSpecialists } from "../specialists/use-specialists";

const DOT: Record<Specialist["status"], string> = {
  running: "bg-status-working motion-safe:animate-[rkPulse_1.2s_ease-in-out_infinite]",
  waiting: "bg-warning",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground/40",
  completed: "bg-muted-foreground/40",
};

/** The Chief of Staff's specialists below its row, shown only while there are any. */
export function SidebarSpecialists({
  selectedRunId,
  onOpen,
}: {
  selectedRunId: string | undefined;
  onOpen: (runId: string) => void;
}) {
  const specialists = useSpecialists();
  if (specialists.length === 0) return null;
  return (
    <SpecialistsSection specialists={specialists} selectedRunId={selectedRunId} onOpen={onOpen} />
  );
}

export function SpecialistsSection({
  specialists,
  selectedRunId,
  onOpen,
}: {
  specialists: readonly Specialist[];
  selectedRunId: string | undefined;
  onOpen: (runId: string) => void;
}) {
  const statusWord = useSpecialistStatusWord();
  return (
    <section data-testid="sidebar-specialists" className="mt-3 flex flex-col gap-0.5">
      <SectionHeading variant="label" className="px-2.5 pb-1">
        <Trans>Specialists</Trans>
      </SectionHeading>
      {specialists.map((specialist) => {
        const line =
          specialist.status === "running"
            ? specialist.progress || statusWord("running")
            : statusWord(specialist.status);
        return (
          <button
            key={specialist.runId}
            type="button"
            data-testid="specialist-row"
            data-specialist-status={specialist.status}
            aria-current={selectedRunId === specialist.runId ? "true" : undefined}
            onClick={() => onOpen(specialist.runId)}
            className={`flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-start ${
              selectedRunId === specialist.runId ? "bg-sidebar-accent" : "hover:bg-accent"
            }`}
          >
            <span
              aria-hidden="true"
              className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[specialist.status]}`}
            />
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block truncate text-body-sm font-medium text-foreground">
                {specialist.name}
              </span>
              <span dir="auto" className="block truncate text-label text-muted-foreground">
                {specialist.task}
              </span>
              <span
                dir="auto"
                data-testid="specialist-status"
                className={`mt-0.5 block truncate text-label ${specialistStatusClass(specialist.status)}`}
              >
                {line}
              </span>
            </span>
          </button>
        );
      })}
    </section>
  );
}
