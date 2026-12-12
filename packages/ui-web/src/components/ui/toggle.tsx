"use client";

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cn } from "@rakazo/ui-web/lib/utils";
import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { controlHeight } from "../../lib/control-size.js";

const toggleVariants = cva(
  "group/toggle inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-3 text-body font-medium whitespace-nowrap select-none hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "aria-pressed:bg-cite-bg aria-pressed:text-cite-fg",
        outline: "border border-control-edge aria-pressed:bg-cite-bg aria-pressed:text-cite-fg",
        segmented:
          "text-body-sm text-muted-foreground aria-pressed:bg-card aria-pressed:text-card-foreground aria-pressed:shadow-card",
      },
      size: {
        default: `${controlHeight.default} max-sm:h-11`,
        sm: `${controlHeight.sm} text-body-sm`,
        lg: controlHeight.lg,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Toggle, toggleVariants };
