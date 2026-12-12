import { CircleAlert, CircleCheck, TriangleAlert } from "@rakazo/ui-web/icons";
import type { ReactNode } from "react";

const tones = {
  error: {
    role: "alert",
    Icon: CircleAlert,
    box: "border-danger-edge bg-danger-bg",
    icon: "text-destructive",
  },
  warning: {
    role: "status",
    Icon: TriangleAlert,
    box: "border-warning/30 bg-warning-bg",
    icon: "text-warning",
  },
  success: {
    role: "status",
    Icon: CircleCheck,
    box: "border-success/30 bg-success-bg",
    icon: "text-success",
  },
} as const;

/** A tinted message box: the tone's icon carries the colour, so the text stays readable. */
export function Notice({
  tone,
  className = "",
  children,
}: {
  tone: keyof typeof tones;
  className?: string;
  children: ReactNode;
}) {
  const { role, Icon, box, icon } = tones[tone];
  return (
    <div
      role={role}
      className={`flex gap-2 rounded-lg border p-3 text-body-sm text-foreground ${box} ${className}`}
    >
      <Icon aria-hidden className={`size-5 shrink-0 ${icon}`} strokeWidth={1.6} />
      <p className="min-w-0 wrap-anywhere">{children}</p>
    </div>
  );
}
