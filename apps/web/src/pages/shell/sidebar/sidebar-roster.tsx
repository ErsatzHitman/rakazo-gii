import { Trans, useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@rakazo/contracts";
import { BotAvatar, Button, Tooltip, TooltipContent, TooltipTrigger } from "@rakazo/ui-web";
import { CircleAlert, Globe, Lock, Settings, Users } from "lucide-react";
import { IconTooltip } from "../../../components/IconTooltip";
import {
  rosterHasUndismissedRunError,
  rosterWorkStatusLabel,
} from "../../../lib/chat/roster-status";
import { FALLBACK_BOT_COLOR } from "../chat/chat-shared";
import { SidebarSpecialists } from "./sidebar-specialists";
import type { SidebarSpace } from "./use-sidebar-view";

/**
 * Each Space's Chief of Staff, and below the open Space's one the specialists it has started.
 * A Space is named above its row only when there is more than one.
 */
export function SidebarRoster({
  spaces,
  currentSpaceId,
  activeBotId,
  openSpaceChat,
  openSpaceSettings,
  dismissedRunErrorIds,
  displayedRunError,
  selectedSpecialistId,
  openSpecialist,
  mini = false,
}: {
  spaces: readonly SidebarSpace[];
  currentSpaceId: string | undefined;
  activeBotId: string | undefined;
  openSpaceChat: (spaceId: string, path: string) => void;
  openSpaceSettings: (spaceId: string) => void;
  dismissedRunErrorIds: ReadonlySet<string>;
  displayedRunError: string | null;
  selectedSpecialistId: string | undefined;
  openSpecialist: (runId: string) => void;
  mini?: boolean;
}) {
  const { t } = useLingui();
  const named = spaces.length > 1;
  return (
    <>
      {spaces.map((space) => {
        const bot = space.bots[0];
        const current = space.id === currentSpaceId;
        const settingsLabel = t`Settings for ${space.name}`;
        return (
          <section
            key={space.id}
            data-sidebar-space={space.id}
            className={`flex flex-col gap-0.5 ${mini ? "items-center" : ""}`}
          >
            {named && !mini ? (
              <div className="mt-2 flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5 text-body-sm text-muted-foreground">
                <span className="flex min-w-0 items-center gap-1.5">
                  {space.hasGuests ? (
                    <Globe size={11} strokeWidth={2} aria-hidden="true" />
                  ) : space.shared ? (
                    <Users size={11} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Lock size={11} strokeWidth={2} aria-hidden="true" />
                  )}
                  <span className="truncate">{space.name}</span>
                  {space.hasGuests ? (
                    <span className="sr-only">
                      <Trans>Shared with guests</Trans>
                    </span>
                  ) : null}
                </span>
                <IconTooltip label={settingsLabel}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground"
                    aria-label={settingsLabel}
                    onClick={() => openSpaceSettings(space.id)}
                  >
                    <Settings className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                  </Button>
                </IconTooltip>
              </div>
            ) : null}
            <ChiefRow
              space={space}
              bot={bot}
              selected={current && bot?.id === activeBotId}
              error={
                bot !== undefined &&
                (rosterHasUndismissedRunError(bot.runErrorId, dismissedRunErrorIds) ||
                  (current && bot.id === activeBotId && Boolean(displayedRunError)))
              }
              mini={mini}
              onOpen={() => openSpaceChat(space.id, bot ? `/app/${bot.id}` : "/app")}
            />
            {current && !mini ? (
              <SidebarSpecialists selectedRunId={selectedSpecialistId} onOpen={openSpecialist} />
            ) : null}
          </section>
        );
      })}
    </>
  );
}

function ChiefRow({
  space,
  bot,
  selected,
  error,
  mini,
  onOpen,
}: {
  space: SidebarSpace;
  bot: SpaceBot | undefined;
  selected: boolean;
  error: boolean;
  mini: boolean;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const name = bot?.name ?? t`Chief of Staff`;
  const working = bot ? rosterWorkStatusLabel(bot.status) : null;
  const line = error ? t`Error` : (working ?? bot?.preview ?? "");
  const miniUnreadId = `chief-unread-${space.id}`;
  const row = (
    <button
      type="button"
      data-testid="chief-row"
      data-roster-bot-id={bot?.id}
      data-roster-unread={bot?.unread ? "true" : undefined}
      aria-current={selected ? "page" : undefined}
      aria-label={mini ? name : undefined}
      aria-describedby={mini && bot?.unread ? miniUnreadId : undefined}
      onClick={onOpen}
      className={`flex items-center text-start ${
        mini ? "size-12 justify-center rounded-xl" : "w-full gap-3 rounded-xl px-2.5 py-[10px]"
      } ${selected ? "bg-sidebar-accent" : "hover:bg-accent"}`}
    >
      <span className="relative shrink-0">
        <BotAvatar
          avatarSet={bot?.avatarSet}
          color={bot?.color ?? FALLBACK_BOT_COLOR}
          identity={bot?.id ?? space.id}
          size={mini ? 40 : 38}
          status={bot?.status}
        />
        {mini && bot?.unread ? (
          <>
            <span
              aria-hidden="true"
              data-roster-unread-dot
              className="absolute -end-0.5 top-0 size-2 rounded-full bg-unread ring-2 ring-sidebar"
            />
            <span id={miniUnreadId} className="sr-only">
              <Trans> (unread)</Trans>
            </span>
          </>
        ) : null}
      </span>
      {mini ? null : (
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-1.5">
            <span
              dir="auto"
              data-roster-bot-name=""
              className={`truncate text-body-sm text-foreground ${bot?.unread ? "font-semibold" : "font-medium"}`}
            >
              {name}
            </span>
            {bot?.unread ? (
              <>
                <span
                  aria-hidden="true"
                  data-roster-unread-dot
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-unread"
                />
                <span className="sr-only">
                  <Trans> (unread)</Trans>
                </span>
              </>
            ) : null}
          </span>
          {line ? (
            <span
              dir="auto"
              data-roster-status={error ? "error" : working ? bot?.status : undefined}
              className={`mt-1 flex items-center gap-1 truncate text-label ${
                error
                  ? "font-medium text-destructive"
                  : working
                    ? "font-semibold text-status-working"
                    : bot?.unread
                      ? "font-medium text-foreground/75"
                      : "text-muted-foreground"
              }`}
            >
              {error ? <CircleAlert size={12} aria-hidden="true" /> : null}
              <span className="truncate">{line}</span>
            </span>
          ) : null}
        </span>
      )}
    </button>
  );
  if (!mini) return row;
  return (
    <Tooltip>
      <TooltipTrigger render={row} />
      <TooltipContent side="inline-end" sideOffset={8} arrow={false}>
        <span dir="auto">{line ? `${name}: ${line}` : name}</span>
      </TooltipContent>
    </Tooltip>
  );
}
