import { t } from "@lingui/core/macro";
import type { Specialist, SpecialistStatus } from "@rakazo/contracts";
import { mobileTokens } from "../appearance/appearance";

/** How a specialist reads at a glance, apart from the exact status the server keeps. */
export type SpecialistTone = "working" | "attention" | "done" | "failed" | "stopped";

const TONES: Record<SpecialistStatus, SpecialistTone> = {
  running: "working",
  waiting: "attention",
  completed: "done",
  failed: "failed",
  stopped: "stopped",
};

export function specialistTone(status: SpecialistStatus): SpecialistTone {
  return TONES[status];
}

/** The one word that names a specialist's state. */
export function specialistStatusWord(status: SpecialistStatus): string {
  switch (TONES[status]) {
    case "working":
      return t`Working`;
    case "attention":
      return t`Needs you`;
    case "done":
      return t`Done`;
    case "failed":
      return t`Failed`;
    case "stopped":
      return t`Stopped`;
  }
}

/** A specialist still doing its work, which Stop can end. */
export function specialistIsActive(status: SpecialistStatus): boolean {
  return status === "running" || status === "waiting";
}

export function specialistToneColor(tone: SpecialistTone): string {
  const tokens = mobileTokens();
  switch (tone) {
    case "working":
      return tokens.statusWorking;
    case "attention":
      return tokens.foreground;
    case "done":
      return tokens.success;
    case "failed":
      return tokens.destructive;
    case "stopped":
      return tokens.mutedForeground;
  }
}

/** What a row shows under the name: the task, then what it is doing while it works. */
export function specialistRowLines(specialist: Pick<Specialist, "task" | "status" | "progress">): {
  task: string;
  progress: string | null;
} {
  const progress = specialist.progress?.trim() ?? "";
  return {
    task: specialist.task.trim(),
    progress: specialistIsActive(specialist.status) && progress ? progress : null,
  };
}

/** The specialist a chat card stands for, found by the card's message. */
export function specialistForCard(
  specialists: readonly Specialist[] | undefined,
  cardMessageId: string | undefined,
): Specialist | undefined {
  return cardMessageId
    ? specialists?.find((specialist) => specialist.cardMessageId === cardMessageId)
    : undefined;
}
