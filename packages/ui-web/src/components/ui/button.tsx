import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cn } from "@rakazo/ui-web/lib/utils";
import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import { controlHeight, controlSquare } from "../../lib/control-size.js";
import { Spinner } from "./spinner.js";

const buttonVariants = cva(
  "group/button gii-button inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-body font-medium whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-action hover:bg-primary-hover disabled:bg-primary-disabled disabled:text-muted-foreground disabled:opacity-100",
        outline: "border-control-edge hover:bg-accent aria-expanded:bg-accent",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-accent",
        ghost:
          "hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground",
        destructive: "bg-destructive-fill text-destructive-foreground hover:brightness-95",
        "destructive-secondary":
          "bg-secondary text-secondary-foreground hover:bg-danger-bg hover:text-destructive active:bg-danger-bg aria-expanded:bg-danger-bg aria-expanded:text-destructive",
        link: "text-link underline-offset-4 hover:underline focus-visible:underline",
        text: "text-muted-foreground hover:text-foreground aria-expanded:text-foreground",
        floating: "glass bg-clip-border text-foreground",
      },
      size: {
        default: `${controlHeight.default} max-sm:h-11 gap-2 px-4`,
        xs: `${controlHeight.xs} gap-1 px-2 text-label [&_svg:not([class*='size-'])]:size-3.5`,
        sm: `${controlHeight.sm} gap-1 px-3 text-body-sm`,
        lg: `${controlHeight.lg} gap-2 px-4`,
        xl: `${controlHeight.xl} gap-2 px-5`,
        icon: `${controlSquare.default} max-sm:size-11`,
        "icon-xs": `${controlSquare.xs} [&_svg:not([class*='size-'])]:size-3.5`,
        "icon-sm": controlSquare.sm,
        "icon-lg": controlSquare.lg,
      },
    },
    compoundVariants: [{ variant: "text", className: "px-0" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  pendingLabel,
  children,
  ...props
}: ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /** Pass the localized progress label while busy. The button stays reachable but cannot submit again. */
    pendingLabel?: ReactNode;
  }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
      {...(pendingLabel && { disabled: true, focusableWhenDisabled: true, "aria-busy": true })}
    >
      {pendingLabel ? (
        <>
          <Spinner aria-hidden="true" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
