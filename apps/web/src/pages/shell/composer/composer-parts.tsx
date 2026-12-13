import { useLingui } from "@lingui/react/macro";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import type { ComposerMention, SLASH_ACTIONS, SlashActionId } from "@rakazo/core";
import { mentionChipKey, truncateSlashDescription } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { ArrowUp, Box, Paperclip, Settings, X } from "@rakazo/ui-web/icons";
import type { ReactNode, RefObject } from "react";
import type { PendingAttachment } from "../chat/chat-shared";
import { MentionOptionIcon, slashActionLabel } from "./composer-mentions";
import type { useHoldToTalk } from "./hold-to-talk";
import { HoldToTalkControls } from "./hold-to-talk";

/** The files waiting to go with the next message, each with its remove button. */
export function PendingAttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: PendingAttachment[];
  onRemove: (attachment: PendingAttachment) => void;
}) {
  const { t } = useLingui();
  if (!attachments.length) return null;
  return (
    <div className="col-span-2 row-start-1 flex min-w-0 flex-wrap gap-2 px-2">
      {attachments.map((attachment) => (
        <div
          key={attachment.id}
          className="flex min-w-0 items-center gap-2 rounded-lg bg-accent px-3 py-1 text-body-sm text-foreground"
        >
          {attachment.previewUrl ? (
            <img
              src={attachment.previewUrl}
              alt={attachment.file.name}
              className="h-8 w-8 rounded object-cover"
            />
          ) : (
            <Paperclip size={14} strokeWidth={1.8} />
          )}
          <span className="max-w-[180px] truncate" dir="auto">
            {attachment.file.name}
          </span>
          <button
            type="button"
            aria-label={t`Remove ${attachment.file.name}`}
            onClick={() => onRemove(attachment)}
            className="grid size-6 place-items-center text-muted-foreground hover:text-foreground"
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The `@` list; the message field keeps focus and points at the highlighted option. */
export function MentionPicker({
  listboxId,
  options,
  activeIndex,
  onPick,
  onHighlight,
}: {
  listboxId: string;
  options: ComposerMention[];
  activeIndex: number;
  onPick: (mention: ComposerMention) => void;
  onHighlight: (mention: ComposerMention) => void;
}) {
  const { t } = useLingui();
  // Options sharing a name are told apart by their kind and visible subtitle. Bot and group
  // subtitles already name their kind; routine and connector subtitles do not.
  const nameCounts = new Map<string, number>();
  for (const { name } of options) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const kindLabels: Partial<Record<ComposerMention["kind"], string>> = {
    routine: t`Routine`,
    connector: t`Connector`,
  };
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={t`Mentions`}
      data-testid="mention-picker"
      className="mb-2 overflow-hidden max-h-[min(40vh,20rem)] overflow-y-auto rounded-lg border border-border bg-popover shadow-overlay animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
    >
      {options.map((mention, index) => {
        const optionId = `${listboxId}-option-${index}`;
        const highlighted = index === activeIndex;
        const details =
          (nameCounts.get(mention.name) ?? 0) > 1
            ? [kindLabels[mention.kind], mention.subtitle].filter(Boolean).join(", ")
            : "";
        return (
          <button
            id={optionId}
            key={mentionChipKey(mention)}
            type="button"
            role="option"
            aria-selected={highlighted}
            aria-label={details ? t`@${mention.name}, ${details}` : t`@${mention.name}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(mention)}
            // Opening the list under a stationary pointer must not steal the keyboard highlight.
            onMouseMove={() => onHighlight(mention)}
            className={`flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start hover:bg-accent ${
              highlighted ? "bg-accent" : ""
            }`}
          >
            <MentionOptionIcon mention={mention} />
            <span className="min-w-0">
              <span dir="auto" className="block text-body text-foreground">
                @{mention.name}
              </span>
              {mention.subtitle ? (
                <span dir="auto" className="block truncate text-body-sm text-muted-foreground">
                  {mention.subtitle}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The `/` list: skills to attach, then actions to run. */
export function SlashPicker({
  listboxId,
  activeIndex,
  onHighlight,
  skills,
  actions,
  onSkill,
  onAction,
}: {
  listboxId: string;
  activeIndex: number;
  onHighlight: (key: string) => void;
  skills: AgentSkillCatalogEntry[];
  actions: ReadonlyArray<(typeof SLASH_ACTIONS)[number]>;
  onSkill: (skill: AgentSkillCatalogEntry) => void;
  onAction: (action: SlashActionId) => void;
}) {
  const { t } = useLingui();
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={t`Command menu`}
      data-testid="slash-picker"
      className="mb-2 overflow-hidden max-h-[min(40vh,20rem)] overflow-y-auto rounded-lg border border-border bg-popover shadow-overlay"
    >
      {skills.map((skill, index) => (
        <button
          id={`${listboxId}-option-${index}`}
          key={skill.id}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          aria-label={t`Skill ${skill.name}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSkill(skill)}
          onMouseMove={() => onHighlight(`skill:${skill.id}`)}
          className={`flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start hover:bg-accent ${
            index === activeIndex ? "bg-accent" : ""
          }`}
        >
          <Box size={16} strokeWidth={1.7} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span dir="auto" className="block text-body text-foreground">
              {skill.name}
            </span>
            <span dir="auto" className="block truncate text-body-sm text-muted-foreground">
              {truncateSlashDescription(skill.description)}
            </span>
          </span>
        </button>
      ))}
      {actions.map((action, actionIndex) => {
        const label = slashActionLabel(action.id);
        const index = skills.length + actionIndex;
        return (
          <button
            id={`${listboxId}-option-${index}`}
            key={action.id}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            aria-label={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onAction(action.id)}
            onMouseMove={() => onHighlight(`action:${action.id}`)}
            className={`flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start hover:bg-accent ${
              index === activeIndex ? "bg-accent" : ""
            }`}
          >
            <Settings size={16} strokeWidth={1.7} className="shrink-0 text-muted-foreground" />
            <span className="text-body text-foreground">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The dictation mic, Send, and while a reply runs, Stop. */
export function ComposerActions({
  actionsRef,
  talk,
  running,
  showTalk,
  talkDisabled,
  sendDisabled,
  stopDisabled,
  sending,
  modelPicker,
  onSend,
  onStop,
}: {
  actionsRef: RefObject<HTMLDivElement | null>;
  talk: ReturnType<typeof useHoldToTalk>;
  running: boolean;
  /** The mic shows beside Send whenever dictation can work. */
  showTalk: boolean;
  talkDisabled: boolean;
  sendDisabled: boolean | undefined;
  stopDisabled: boolean;
  sending: boolean;
  modelPicker?: ReactNode;
  onSend: () => void;
  onStop: () => void;
}) {
  const { t } = useLingui();
  const stop = running && !talk.recording?.locked;
  return (
    <div ref={actionsRef} className="col-start-2 flex min-w-0 items-center justify-end gap-1">
      {talk.recording?.locked ? (
        <HoldToTalkControls talk={talk} />
      ) : (
        <>
          {modelPicker}
          {showTalk ? <HoldToTalkControls talk={talk} disabled={talkDisabled} /> : null}
          {stop && !sendDisabled ? (
            <Button variant="ghost" size="icon" aria-label={t`Send message`} onClick={onSend}>
              <ArrowUp size={18} />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label={stop ? t`Stop response` : t`Send message`}
            focusableWhenDisabled={sending}
            disabled={stop ? stopDisabled : sendDisabled}
            onClick={stop ? onStop : onSend}
            data-composer-action=""
            className="shrink-0 disabled:pointer-events-auto bg-composer-foreground text-composer hover:bg-composer-foreground hover:text-composer disabled:opacity-40 group-data-[disabled]/composer:data-[disabled]:text-background group-data-[disabled]/composer:data-[disabled]:opacity-60"
          >
            {stop ? (
              <span key="stop" className="block size-3 rounded-[2px] bg-current" />
            ) : (
              <ArrowUp key="send" size={18} />
            )}
          </Button>
        </>
      )}
    </div>
  );
}
