import type { BotAvatarSet } from "@rakazo/contracts";
import { splitPeerLabel } from "@rakazo/core";
import type { GroupAvatarMember } from "@rakazo/ui-web";
import { BotAvatar, GroupAvatar } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { ActivityGlyph, ToolGlyph } from "./Activity";

export function CollaborationMarker({
  color,
  avatarSet,
  identity,
  label,
  peerName,
  onClick,
}: {
  color: string;
  avatarSet?: BotAvatarSet;
  identity: string;
  label: string;
  peerName: string;
  /** Opens the exchange; without it the marker only labels it. */
  onClick?: () => void;
}) {
  const parts = splitPeerLabel(label, peerName);
  return (
    <div className="flex min-w-0 max-w-full justify-center">
      <Chip
        onClick={onClick}
        label={label}
        className="inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-body-sm text-muted-foreground transition-colors"
      >
        {parts.before ? <span className="whitespace-pre-wrap">{parts.before}</span> : null}
        <BotAvatar avatarSet={avatarSet} color={color} identity={identity} size={16} />
        {parts.name ? (
          <span dir="auto" className="truncate font-medium">
            {parts.name}
          </span>
        ) : null}
        {parts.after ? <span className="whitespace-pre-wrap">{parts.after}</span> : null}
      </Chip>
    </div>
  );
}

function Chip({
  onClick,
  label,
  className,
  children,
}: {
  onClick?: () => void;
  label: string;
  className: string;
  children: ReactNode;
}) {
  if (!onClick) {
    return (
      <div data-testid="peer-receipt-chip" className={className}>
        {children}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid="peer-receipt-chip"
      aria-label={label}
      onClick={onClick}
      className={`${className} hover:text-foreground/75 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2`}
    >
      {children}
    </button>
  );
}

/** The working bot with what it is doing right now, such as its current tool call. */
export function ActiveBotGlyph({
  bots,
  label,
  tool,
}: {
  bots: GroupAvatarMember[];
  label: string;
  tool?: boolean;
}) {
  return (
    <div role="status" className="flex min-h-10 min-w-0 items-center gap-2 px-1">
      <GroupAvatar members={bots} size={28} />
      <span className="inline-flex min-w-0 items-center gap-2 rounded-xl bg-surface-header px-3 py-2 text-body-sm text-muted-foreground">
        {tool ? <ToolGlyph label={label} /> : null}
        <span
          key={label}
          dir="auto"
          className="line-clamp-2 min-w-0 wrap-anywhere motion-safe:animate-in motion-safe:fade-in-0 duration-150"
        >
          {label}
        </span>
        <ActivityGlyph status="running" />
      </span>
    </div>
  );
}
