import type { SpecialistStatus } from "@rakazo/contracts";

/** The text color a specialist's status takes: working reads as live, the rest as their meaning. */
export function specialistStatusClass(status: SpecialistStatus): string {
  switch (status) {
    case "running":
      return "text-status-working";
    case "waiting":
      return "text-warning";
    case "failed":
      return "text-destructive";
    default:
      return "text-muted-foreground";
  }
}

/** Whether the specialist still works, so it can be stopped. */
export function specialistIsActive(status: SpecialistStatus): boolean {
  return status === "running" || status === "waiting";
}
