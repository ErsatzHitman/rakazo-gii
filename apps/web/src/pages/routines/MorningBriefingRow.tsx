import { useLingui } from "@lingui/react/macro";
import type { MorningBriefing, Routine } from "@rakazo/contracts";
import { MORNING_BRIEFING_UNAVAILABLE } from "@rakazo/contracts";
import { localizedClock, localTimezone, ROUTINE_SCHEDULE_TIMES } from "@rakazo/core";
import { cronLabels } from "@rakazo/i18n/cron";
import { OptionSelect, Switch } from "@rakazo/ui-web";
import { Sunrise } from "@rakazo/ui-web/icons";
import { useQueryClient } from "@tanstack/react-query";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorCode, errorText } from "../../lib/query/user-error";
import { routineTriggerSummary } from "./RoutineList";

/**
 * The one switch that has the Chief send a briefing every morning, drawn like a routine row
 * because it is one. A time choice appears once it is on.
 */
export function MorningBriefingRow({
  briefing,
  routine,
  onOpen,
  onSaved,
}: {
  briefing: MorningBriefing;
  /** The briefing's routine when the panel's list holds it, so its name can open the editor. */
  routine: Routine | undefined;
  onOpen: (routine: Routine) => void;
  onSaved: () => unknown;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const getKey = queries.morningBriefing.get.key();
  const change = useSave({
    save: (next: { enabled: boolean; time?: string }, rpc) =>
      rpc.morningBriefing.set({ ...next, timeZone: localTimezone() }),
    stale: [getKey, queries.routines.list.key(), queries.upcoming.list.key()],
    onSaved,
    // The Chief changed hands, so read again and the row goes.
    onFailed: (error) => {
      if (errorCode(error) === MORNING_BRIEFING_UNAVAILABLE)
        return queryClient.invalidateQueries({ queryKey: getKey });
    },
  });
  const enabled = change.pending ? (change.input?.enabled ?? briefing.enabled) : briefing.enabled;
  const time = change.pending ? (change.input?.time ?? briefing.time) : briefing.time;
  const name = t`Morning briefing`;
  return (
    <div data-testid="morning-briefing" className="space-y-1">
      <div className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 hover:bg-accent">
        <span className="grid h-5 w-5 place-items-center">
          <Sunrise size={16} strokeWidth={1.6} className="text-muted-foreground" aria-hidden />
        </span>
        {routine ? (
          <button
            type="button"
            onClick={() => onOpen(routine)}
            className="min-w-0 flex-1 truncate text-start text-body-lg font-medium text-foreground"
          >
            {name}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-body-lg font-medium text-foreground">
            {name}
          </span>
        )}
        {enabled && time ? (
          <OptionSelect
            size="sm"
            className="w-fit"
            value={time}
            aria-label={t`Time of day`}
            disabled={change.pending}
            options={ROUTINE_SCHEDULE_TIMES.map((clock) => ({
              value: clock,
              label: localizedClock(clock, i18n.locale),
            }))}
            onValueChange={(next) => change.run({ enabled: true, time: next })}
          />
        ) : null}
        {briefing.enabled && !briefing.time && routine ? (
          <span className="shrink-0 text-body-sm text-muted-foreground">
            {routineTriggerSummary(routine, cronLabels(i18n.locale), i18n.locale)}
          </span>
        ) : null}
        <Switch
          checked={enabled}
          disabled={change.pending}
          aria-label={name}
          onCheckedChange={(next) => change.run({ enabled: next })}
        />
      </div>
      {change.error ? (
        <p role="alert" className="px-2.5 text-body-sm text-destructive">
          {errorText(change.error, t`Could not update the morning briefing`)}
        </p>
      ) : null}
    </div>
  );
}
