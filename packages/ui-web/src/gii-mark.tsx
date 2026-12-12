import { giiMark } from "@rakazo/ui-tokens/mark";

/** The adjacent brand or page title supplies the accessible name. */
export function GiiMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={giiMark.viewBox}
      className={className}
      fill="var(--mark)"
    >
      <path transform={giiMark.transform} d={giiMark.path} />
    </svg>
  );
}
