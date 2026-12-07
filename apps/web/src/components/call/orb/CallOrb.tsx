import type { LiveOrbState } from "@rakazo/core";
import { cn, defaultBotAvatarValue } from "@rakazo/ui-web";
import { useLayoutEffect, useRef } from "react";
import { readCallLevels } from "../../../lib/calls/live/call-levels";
import type { OrbFrame } from "./orb-frame";
import { smoothLevel, stepOrb, stillFrame } from "./orb-frame";
import { useOrbMotion } from "./use-orb-motion";

/** 30 frames a second is plenty for a soft glow. */
const FRAME_MS = 33;
const CONNECT_SECONDS = 1.4;
const BREATH_SECONDS = 4;
const PULSE_SECONDS = 3;
/** Degrees a second the working arc turns. */
const ARC_SPEED = 120;
const ARC_RADIUS = 56;
const ARC_LENGTH = (2 * Math.PI * ARC_RADIUS) / 4;
const TAU = 2 * Math.PI;

type Layer = SVGGElement | null;
type Shape = SVGCircleElement | null;

interface OrbParts {
  connecting: { layer: Layer; ring: Shape };
  listening: { layer: Layer; inner: Shape; outer: Shape };
  speaking: { layer: Layer; disc: Shape };
  working: { layer: Layer; arc: Shape };
  awaiting: { layer: Layer; ring: Shape };
  muted: { layer: Layer };
}

function write(element: Element | null, name: string, value: number | string) {
  element?.setAttribute(name, typeof value === "number" ? value.toFixed(2) : value);
}

function paint(parts: OrbParts, { weights, phase }: OrbFrame) {
  write(parts.connecting.layer, "opacity", weights.connecting);
  const ping = (phase % CONNECT_SECONDS) / CONNECT_SECONDS;
  write(parts.connecting.ring, "r", 52 + 16 * ping);
  write(parts.connecting.ring, "opacity", 1 - ping);

  write(parts.listening.layer, "opacity", weights.listening);
  const breath = Math.sin((TAU * phase) / BREATH_SECONDS);
  write(parts.listening.inner, "r", 54 + 3 * breath);
  write(parts.listening.outer, "r", 61 - 3 * breath);

  write(parts.speaking.layer, "opacity", weights.speaking);
  write(parts.speaking.disc, "r", 50 + 4 * Math.sin(phase * 5) + 2 * Math.sin(phase * 8.3));

  write(parts.working.layer, "opacity", weights.working);
  write(parts.working.arc, "transform", `rotate(${((phase * ARC_SPEED) % 360).toFixed(1)} 80 80)`);

  write(parts.awaiting.layer, "opacity", weights.awaiting);
  write(parts.awaiting.ring, "r", ARC_RADIUS + 2 * Math.sin((TAU * phase) / PULSE_SECONDS));

  write(parts.muted.layer, "opacity", weights.muted);
}

/**
 * The call's presence: layers fade into one another as the call changes state, and the voice only
 * nudges their speed. One animation loop writes attributes straight to the shapes, so nothing
 * re-renders per frame, and none runs while the person wants less motion or the page is hidden.
 */
export default function CallOrb({
  state,
  color,
  className,
}: {
  state: LiveOrbState;
  color: string;
  className?: string;
}) {
  const { reduced, hidden } = useOrbMotion();
  const parts = useRef<OrbParts>({
    connecting: { layer: null, ring: null },
    listening: { layer: null, inner: null, outer: null },
    speaking: { layer: null, disc: null },
    working: { layer: null, arc: null },
    awaiting: { layer: null, ring: null },
    muted: { layer: null },
  });
  const frame = useRef<OrbFrame>(stillFrame(state));
  const level = useRef(0);
  const bot = defaultBotAvatarValue(color);

  useLayoutEffect(() => {
    if (reduced) {
      frame.current = stillFrame(state);
      paint(parts.current, frame.current);
      return;
    }
    paint(parts.current, frame.current);
    if (hidden) return;
    let last: number | null = null;
    let handle = 0;
    const tick = (now: number) => {
      handle = requestAnimationFrame(tick);
      if (last !== null && now - last < FRAME_MS) return;
      const elapsed = last === null ? 0 : now - last;
      last = now;
      const levels = readCallLevels();
      level.current = smoothLevel(
        level.current,
        state === "speaking" ? levels.output : levels.input,
        elapsed,
      );
      frame.current = stepOrb(frame.current, elapsed, state, level.current);
      paint(parts.current, frame.current);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [state, reduced, hidden]);

  return (
    <svg
      viewBox="0 0 160 160"
      aria-hidden="true"
      data-state={state}
      className={cn("pointer-events-none absolute -inset-6 size-[calc(100%+3rem)]", className)}
      fill="none"
    >
      <g
        ref={(node) => {
          parts.current.connecting.layer = node;
        }}
        opacity={0}
      >
        <circle
          ref={(node) => {
            parts.current.connecting.ring = node;
          }}
          cx={80}
          cy={80}
          r={52}
          stroke={bot}
          strokeWidth={2}
        />
      </g>
      <g
        ref={(node) => {
          parts.current.listening.layer = node;
        }}
        opacity={0}
        className="stroke-muted-foreground"
      >
        <circle
          ref={(node) => {
            parts.current.listening.inner = node;
          }}
          cx={80}
          cy={80}
          r={54}
          strokeWidth={1}
        />
        <circle
          ref={(node) => {
            parts.current.listening.outer = node;
          }}
          cx={80}
          cy={80}
          r={61}
          strokeWidth={1}
          opacity={0.5}
        />
      </g>
      <g
        ref={(node) => {
          parts.current.speaking.layer = node;
        }}
        opacity={0}
      >
        <circle
          ref={(node) => {
            parts.current.speaking.disc = node;
          }}
          cx={80}
          cy={80}
          r={50}
          fill={bot}
          fillOpacity={0.18}
        />
      </g>
      <g
        ref={(node) => {
          parts.current.working.layer = node;
        }}
        opacity={0}
      >
        <circle
          ref={(node) => {
            parts.current.working.arc = node;
          }}
          cx={80}
          cy={80}
          r={ARC_RADIUS}
          stroke={bot}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={`${ARC_LENGTH.toFixed(1)} ${(ARC_LENGTH * 3).toFixed(1)}`}
        />
      </g>
      <g
        ref={(node) => {
          parts.current.awaiting.layer = node;
        }}
        opacity={0}
        className="stroke-foreground"
      >
        <circle
          ref={(node) => {
            parts.current.awaiting.ring = node;
          }}
          cx={80}
          cy={80}
          r={ARC_RADIUS}
          strokeWidth={2}
        />
      </g>
      <g
        ref={(node) => {
          parts.current.muted.layer = node;
        }}
        opacity={0}
        className="stroke-muted-foreground"
      >
        <circle cx={80} cy={80} r={ARC_RADIUS} strokeWidth={1.5} />
      </g>
    </svg>
  );
}
