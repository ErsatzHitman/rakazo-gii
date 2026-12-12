import type { ReactNode } from "react";

export function MessageHoverMetadata({
  side,
  pinned = false,
  children,
}: {
  side: "start" | "end";
  pinned?: boolean;
  children: ReactNode;
}) {
  // Touch shows the rail in-flow below the bubble; hover-capable pointers reveal it beside the bubble on demand.
  const reveal = pinned
    ? "pointer-events-auto opacity-100"
    : "pointer-events-auto opacity-100 side-actions:pointer-events-none side-actions:opacity-0 side-actions:group-hover/message:pointer-events-auto side-actions:group-hover/message:opacity-100 side-actions:focus-within:pointer-events-auto side-actions:focus-within:opacity-100";

  return (
    <div
      data-testid="message-hover-rail"
      className={`absolute top-1/2 z-10 flex -translate-y-1/2 items-center transition-opacity ${reveal} ${
        side === "end" ? "start-full ms-1" : "end-full me-1"
      } inline-actions:static inline-actions:mt-1 inline-actions:w-full inline-actions:translate-y-0 ${
        side === "end"
          ? "inline-actions:ms-0 inline-actions:justify-start"
          : "inline-actions:me-0 inline-actions:justify-end"
      }`}
    >
      {children}
    </div>
  );
}
