import { Trans } from "@lingui/react/macro";
import type { Bot, Ticket, TicketPriority, TicketStatus } from "@rakazo/contracts";
import { TICKET_STATUSES } from "@rakazo/contracts";
import { Badge, Button } from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { CircleAlert, CircleCheck, TriangleAlert } from "@rakazo/ui-web/icons";
import type { ReactNode } from "react";
import { useState } from "react";
import { useTicketPriorityLabels } from "./ticket-priority";
import { useTicketStatusLabels } from "./ticket-status";

const TICKET_DRAG_TYPE = "application/x-rakazo-ticket";

const badgeIcon = {
  success: CircleCheck,
  warning: TriangleAlert,
  destructive: CircleAlert,
};

const statusTones: Partial<Record<TicketStatus, keyof typeof badgeIcon>> = {
  blocked: "warning",
  done: "success",
};

const priorityTones: Partial<Record<TicketPriority, keyof typeof badgeIcon>> = {
  high: "warning",
  urgent: "destructive",
};

function TicketBadge({ tone, children }: { tone?: keyof typeof badgeIcon; children: ReactNode }) {
  const Icon = tone ? badgeIcon[tone] : null;
  return (
    <Badge variant={tone ?? "secondary"}>
      {Icon ? <Icon aria-hidden size={16} /> : null}
      {children}
    </Badge>
  );
}

type TicketViewProps = {
  tickets: Ticket[];
  bots: Bot[];
  onOpen: (id: string) => void;
};

export function BoardColumns({
  tickets,
  bots,
  onOpen,
  moving,
  onMove,
}: TicketViewProps & {
  moving: boolean;
  onMove: (id: string, status: TicketStatus) => void;
}) {
  const statuses = useTicketStatusLabels();
  const priorities = useTicketPriorityLabels();
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [destination, setDestination] = useState<TicketStatus | null>(null);
  const dragged = tickets.find((ticket) => ticket.id === draggedId);

  function finishDrag() {
    setDraggedId(null);
    setDestination(null);
  }

  return (
    <div data-testid="board-columns" className="flex min-h-full gap-3">
      {TICKET_STATUSES.map((status) => {
        const canDrop = dragged && dragged.status !== status && !moving;
        return (
          <section
            key={status}
            aria-labelledby={`board-column-${status}`}
            className={`min-w-48 flex-1 space-y-3 rounded-xl ${canDrop && destination === status ? "bg-muted ring-1 ring-border" : ""}`}
            onDragOver={(event) => {
              if (!canDrop) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDestination(status);
            }}
            onDragLeave={(event) => {
              if (
                !(event.relatedTarget instanceof Node) ||
                !event.currentTarget.contains(event.relatedTarget)
              ) {
                setDestination((current) => (current === status ? null : current));
              }
            }}
            onDrop={(event) => {
              if (!canDrop || event.dataTransfer.getData(TICKET_DRAG_TYPE) !== dragged.id) return;
              event.preventDefault();
              finishDrag();
              onMove(dragged.id, status);
            }}
          >
            <h2 id={`board-column-${status}`} className="flex px-1 py-1">
              <TicketBadge tone={statusTones[status]}>{statuses[status]}</TicketBadge>
            </h2>
            {tickets
              .filter((ticket) => ticket.status === status)
              .map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  data-testid={`board-card-${ticket.id}`}
                  className="flex w-full flex-col items-start gap-2 rounded-xl bg-card p-4 text-start text-body shadow-card transition-colors hover:bg-accent enabled:cursor-grab focus-visible:outline-2 focus-visible:outline-ring"
                  draggable={!moving}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData(TICKET_DRAG_TYPE, ticket.id);
                    setDraggedId(ticket.id);
                  }}
                  onDragEnd={finishDrag}
                  onClick={() => onOpen(ticket.id)}
                >
                  <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-label text-muted-foreground">{ticket.ref}</span>
                    {ticket.priority !== "normal" ? (
                      <TicketBadge tone={priorityTones[ticket.priority]}>
                        {priorities[ticket.priority]}
                      </TicketBadge>
                    ) : null}
                  </span>
                  <span className="w-full wrap-anywhere font-semibold">{ticket.title}</span>
                  {ticket.assigneeBotId ? (
                    <span className="text-label text-muted-foreground">
                      {bots.find((bot) => bot.id === ticket.assigneeBotId)?.name}
                    </span>
                  ) : null}
                </button>
              ))}
          </section>
        );
      })}
    </div>
  );
}

export function TicketTable({ tickets, bots, onOpen }: TicketViewProps) {
  const statuses = useTicketStatusLabels();
  const priorities = useTicketPriorityLabels();

  return (
    <div className="overflow-hidden rounded-xl bg-card shadow-card">
      <Table className="min-w-2xl table-fixed">
        <colgroup>
          <col className="w-[46%]" />
          <col className="w-[19%]" />
          <col className="w-[20%]" />
          <col className="w-[15%]" />
        </colgroup>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="px-4 text-label text-muted-foreground">
              <Trans>Ticket</Trans>
            </TableHead>
            <TableHead scope="col" className="px-4 text-label text-muted-foreground">
              <Trans>Status</Trans>
            </TableHead>
            <TableHead scope="col" className="px-4 text-label text-muted-foreground">
              <Trans>Owner</Trans>
            </TableHead>
            <TableHead scope="col" className="px-4 text-label text-muted-foreground">
              <Trans>Priority</Trans>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tickets.map((ticket) => (
            <TableRow key={ticket.id} className="focus-within:bg-muted/50">
              <TableCell className="px-4 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start px-0 text-body hover:bg-transparent hover:text-link"
                  onClick={() => onOpen(ticket.id)}
                >
                  <span className="shrink-0 text-label font-normal text-muted-foreground">
                    {ticket.ref}
                  </span>
                  <span className="truncate">{ticket.title}</span>
                </Button>
              </TableCell>
              <TableCell className="px-4 py-2">
                <TicketBadge tone={statusTones[ticket.status]}>
                  {statuses[ticket.status]}
                </TicketBadge>
              </TableCell>
              <TableCell className="truncate px-4 py-2 text-muted-foreground">
                {bots.find((bot) => bot.id === ticket.assigneeBotId)?.name ?? "—"}
              </TableCell>
              <TableCell className="px-4 py-2">
                <TicketBadge tone={priorityTones[ticket.priority]}>
                  {priorities[ticket.priority]}
                </TicketBadge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
