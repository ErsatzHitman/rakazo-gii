import { cn } from "@rakazo/ui-web/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("relative overflow-hidden rounded-md bg-accent", className)}
      {...props}
    />
  );
}

export { Skeleton };
