import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { ChevronRight, Plus } from "@rakazo/ui-web/icons";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";
import { PanelSection } from "../shell/bots/bot-settings-sections";
import type { BotRoutineList } from "../shell/use-routine-list";
import { MorningBriefingRow } from "./MorningBriefingRow";
import { ROUTINE_PREVIEW_COUNT, RoutineList } from "./RoutineList";

/**
 * The Routines section of a bot's panel. On the Chief of Staff it opens with the Morning briefing
 * row, which stands for that routine, so the preview below leaves it out.
 */
export function BotRoutinesSection({
  botId,
  routines,
  onOpenAll,
}: {
  botId: string;
  routines: BotRoutineList;
  onOpenAll: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const read = useQuery(queries.morningBriefing.get.queryOptions({ input: { botId } })).data;
  const { onBriefingSaved, ...list } = routines;
  const briefing = read?.available ? read : undefined;
  const briefingRoutine = briefing?.routineId
    ? list.routines.find((routine) => routine.id === briefing.routineId)
    : undefined;
  const others = briefingRoutine
    ? list.routines.filter((routine) => routine.id !== briefingRoutine.id)
    : list.routines;
  return (
    <PanelSection
      label={
        others.length > ROUTINE_PREVIEW_COUNT ? (
          <button
            type="button"
            onClick={onOpenAll}
            className="flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Trans>Routines</Trans>
            <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
          </button>
        ) : (
          <Trans>Routines</Trans>
        )
      }
      action={
        others.length > 0 ? (
          <Button
            variant="ghost"
            size="icon-xs"
            data-testid="routine-create-button"
            aria-label={t`Create routine`}
            onClick={list.onCreate}
          >
            <Plus className="size-4" />
          </Button>
        ) : null
      }
    >
      {briefing ? (
        <MorningBriefingRow
          briefing={briefing}
          routine={briefingRoutine}
          onOpen={list.onEdit}
          onSaved={onBriefingSaved}
        />
      ) : null}
      <RoutineList {...list} routines={others} preview />
    </PanelSection>
  );
}
