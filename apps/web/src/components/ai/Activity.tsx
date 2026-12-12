import type { ActivityStatus } from "@rakazo/chat-ui/tool-activity";
import { toolActivityIcon } from "@rakazo/chat-ui/tool-activity";
import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleStop,
  Clock,
  FileText,
  Globe,
  Loader2,
  Mail,
  Monitor,
  PencilLine,
  Search,
  SquareTerminal,
  Users,
  Wrench,
} from "@rakazo/ui-web/icons";

const toolIcons = {
  agent: Users,
  calendar: CalendarDays,
  computer: Monitor,
  file: FileText,
  draft: PencilLine,
  time: Clock,
  mail: Mail,
  search: Search,
  terminal: SquareTerminal,
  web: Globe,
  tool: Wrench,
};

export function ToolGlyph({ label }: { label: string }) {
  const Icon = toolIcons[toolActivityIcon(label)];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

/** Always paired with visible status text. */
export function ActivityGlyph({ status }: { status: ActivityStatus }) {
  if (status === "unknown") return null;
  if (status === "running")
    return <Loader2 aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />;
  const Icon = status === "done" ? CircleCheck : status === "stopped" ? CircleStop : CircleAlert;
  return <Icon aria-hidden className="size-4 shrink-0" />;
}

export function activityTone(status: ActivityStatus) {
  if (status === "done") return "text-success";
  if (status === "failed") return "text-destructive";
  return "text-muted-foreground";
}
