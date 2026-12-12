import { Trans, useLingui } from "@lingui/react/macro";
import type { PageVisibility } from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
} from "@rakazo/ui-web";
import { ArrowUpRight, Check, Copy, Globe, Lock, Share, Users } from "@rakazo/ui-web/icons";
import type { ReactNode } from "react";
import { useCopyText } from "../../lib/copy-text";

const TILE = "grid size-8 shrink-0 place-items-center rounded-full bg-muted";
const LINK_PILL =
  "gii-button flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border border-control-edge px-3 text-body font-medium hover:bg-accent max-sm:min-h-11";

function OwnerImage({ initial, image }: { initial: string | null; image: string | null }) {
  if (image) return <img src={image} alt="" className="size-8 rounded-full object-cover" />;
  return (
    <span className="grid size-8 place-items-center rounded-full bg-muted text-label font-medium text-muted-foreground">
      {initial}
    </span>
  );
}

/** Who can open a page: only its owner, or anyone holding the link. */
export function SharePopover({
  title,
  owner,
  visibility,
  shareUrl,
  onVisibilityChange,
  pending = false,
  error = null,
  open,
  onOpenChange,
  compact = false,
  people,
}: {
  title: string;
  owner: { name: string; image: string | null };
  /** Null when a change's answer was lost and the page couldn't be read since: either choice sends. */
  visibility: PageVisibility | null;
  shareUrl: string | null;
  onVisibilityChange: (visibility: PageVisibility) => void;
  /** A change is being saved; the choice waits for it. */
  pending?: boolean;
  error?: string | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  compact?: boolean;
  people?: ReactNode;
}) {
  const { t } = useLingui();
  const shownOwner = accountDisplay(owner, t`You`);
  const [copied, copy, copyFailed] = useCopyText();
  const shared = visibility === "link";
  const options: { value: PageVisibility; title: string; detail?: string; icon: ReactNode }[] = [
    {
      value: "private",
      title: t`Only you`,
      // Said where the choice is made: turning the link off breaks it for everyone holding it.
      detail:
        visibility === "link"
          ? t`The shared link stops working`
          : visibility === "people"
            ? t`Removes everyone you added`
            : undefined,
      icon: <Lock className="size-4 text-muted-foreground" strokeWidth={1.5} />,
    },
    {
      value: "people",
      title: t`Specific people`,
      detail: visibility === "link" ? t`The shared link stops working` : undefined,
      icon: <Users className="size-4 text-muted-foreground" strokeWidth={1.5} />,
    },
    {
      value: "link",
      title: t`Anyone with the link`,
      detail:
        visibility === "people"
          ? t`Anyone can view. Removes people you added.`
          : t`Can view without signing in`,
      icon: <Globe className="size-4 text-muted-foreground" strokeWidth={1.5} />,
    },
  ];
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        aria-label={
          shared ? t`Share, anyone with the link can view` : compact ? t`Share` : undefined
        }
        data-shared={shared || undefined}
        render={
          <Button variant="outline" size={compact ? "icon-lg" : "default"} className="relative" />
        }
      >
        {compact ? (
          <>
            <Share className="size-5" strokeWidth={1.8} />
            {shared ? (
              <span className="absolute -top-0.5 -right-0.5 grid size-[18px] place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card">
                <Globe className="size-3" strokeWidth={2} />
              </span>
            ) : null}
          </>
        ) : (
          <>
            {shared ? <Globe className="size-4 text-primary" strokeWidth={1.6} /> : null}
            <Trans>Share</Trans>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        data-testid="page-share"
        className="w-[360px] max-w-[calc(100vw-32px)] gap-3 px-0 py-4"
      >
        <PopoverTitle className="truncate px-4 text-body-lg font-semibold">
          <Trans>Share “{title}”</Trans>
        </PopoverTitle>
        <div className="flex flex-col gap-3 px-4">
          <div className="flex min-h-11 items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full">
              <OwnerImage initial={shownOwner.initial} image={shownOwner.image} />
            </span>
            <span className="min-w-0 flex-1 truncate text-body">{shownOwner.label}</span>
            <span className="px-2 text-label text-muted-foreground">
              <Trans>Owner</Trans>
            </span>
          </div>
          <RadioGroup
            aria-label={t`Who can open this page`}
            value={visibility}
            disabled={pending}
            onValueChange={(value) => onVisibilityChange(value as PageVisibility)}
            className="-mx-1.5 gap-0.5"
          >
            {options.map((option) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control.
              <label
                key={option.value}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl p-2 hover:bg-muted has-data-checked:bg-accent has-disabled:cursor-default"
              >
                <span className={TILE}>{option.icon}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body">{option.title}</span>
                  {option.detail ? (
                    <span className="truncate text-label text-muted-foreground">
                      {option.detail}
                    </span>
                  ) : null}
                </span>
                <RadioGroupItem value={option.value} className="me-1.5" />
              </label>
            ))}
          </RadioGroup>
        </div>
        {visibility === "people" ? people : null}
        {shared && shareUrl !== null ? (
          <div className="mt-0.5 flex flex-col gap-2 px-4">
            <div className="flex gap-2">
              <Button
                variant="ghost"
                className={`${LINK_PILL} ${copied ? "text-success" : ""}`}
                onClick={() => copy(shareUrl)}
              >
                {copied ? <Check className="size-[14px]" strokeWidth={1.8} /> : <Copy />}
                <span className="truncate">
                  {copied ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
                </span>
              </Button>
              <a href={shareUrl} target="_blank" rel="noopener noreferrer" className={LINK_PILL}>
                <ArrowUpRight className="size-4" strokeWidth={1.6} />
                <span className="truncate">
                  <Trans>Open link</Trans>
                </span>
              </a>
            </div>
            {copyFailed ? <ManualCopy url={shareUrl} /> : null}
            <span role="status" className="sr-only">
              {copied ? t`Link copied` : ""}
            </span>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="px-4 text-label text-destructive">
            {error}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** The link, selected, for when the browser would not copy it: the user copies it by hand. */
export function ManualCopy({ url }: { url: string }) {
  const { t } = useLingui();
  return (
    <label className="flex flex-col gap-1 text-label text-muted-foreground">
      <span role="alert">
        <Trans>Couldn't copy. Select the link and copy it.</Trans>
      </span>
      <input
        readOnly
        value={url}
        aria-label={t`Page link`}
        // biome-ignore lint/a11y/noAutofocus: shown only once copying failed, to copy by hand
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        className="h-8 w-full min-w-0 rounded-sm bg-foreground/[0.04] px-2.5 text-body-sm text-foreground ring-[0.5px] ring-border outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </label>
  );
}
