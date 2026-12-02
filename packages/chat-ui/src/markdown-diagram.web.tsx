import { Dialog, DialogClose, DialogContent, DialogTitle } from "@rakazo/ui-web";
import type { CSSProperties } from "react";
import { useRef, useState } from "react";
import { CloseIcon, ExpandIcon, FitIcon, ZoomInIcon, ZoomOutIcon } from "./icons";
import { useMarkdownCopy } from "./markdown-copy";
import type { mermaidSvgImage } from "./mermaid";

/** Shares of the diagram's natural width the zoom buttons step through. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3] as const;
const FIRST_ZOOM = ZOOM_STEPS[0];
const LAST_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? FIRST_ZOOM;

/** The step after `current` in `direction`, held at the ends. Fit sits between steps. */
export function steppedZoom(current: number, direction: 1 | -1): number {
  const margin = 0.001;
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > current + margin) ?? LAST_ZOOM;
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < current - margin) ?? FIRST_ZOOM;
}

/**
 * An Expand button for a drawn diagram, and the dialog it opens: the same image fitted to the
 * window, with buttons to zoom and fit. Scrolling pans a zoomed diagram.
 */
export function DiagramExpand({
  image,
}: {
  image: NonNullable<ReturnType<typeof mermaidSvgImage>>;
}) {
  const copy = useMarkdownCopy();
  const [expanded, setExpanded] = useState(false);
  // null is fit to the window; a number is that share of the natural width.
  const [zoom, setZoom] = useState<number | null>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  const open = (next: boolean) => {
    setExpanded(next);
    setZoom(null);
  };
  const shownScale = () => {
    if (zoom !== null) return zoom;
    const box = imageRef.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return 1;
    return Math.min(box.width / image.width, box.height / image.height);
  };
  const step = (direction: 1 | -1) => setZoom(steppedZoom(shownScale(), direction));

  const atFirst = zoom === FIRST_ZOOM;
  const atLast = zoom === LAST_ZOOM;
  const imageStyle: CSSProperties | undefined =
    zoom === null ? undefined : { width: `${image.width * zoom}px` };

  return (
    <Dialog open={expanded} onOpenChange={open}>
      <button
        type="button"
        className="rk-chat-markdown-copy rk-chat-markdown-expand"
        ref={expandButtonRef}
        onClick={() => open(true)}
        aria-label={copy.expandDiagram}
      >
        <ExpandIcon />
      </button>
      <DialogContent
        size="xl"
        showCloseButton={false}
        initialFocus={closeButtonRef}
        finalFocus={expandButtonRef}
        className="rk-diagram-dialog rk-chat-markdown"
      >
        <DialogTitle className="rk-table-dialog-title">{copy.diagram}</DialogTitle>
        <div className="rk-diagram-head">
          <button
            type="button"
            className="rk-table-tool"
            onClick={() => step(-1)}
            aria-disabled={atFirst}
            aria-label={copy.zoomOutDiagram}
          >
            <ZoomOutIcon />
          </button>
          <button
            type="button"
            className="rk-table-tool"
            onClick={() => step(1)}
            aria-disabled={atLast}
            aria-label={copy.zoomInDiagram}
          >
            <ZoomInIcon />
          </button>
          <button
            type="button"
            className="rk-table-tool"
            onClick={() => setZoom(null)}
            aria-label={copy.fitDiagram}
          >
            <FitIcon />
          </button>
          <DialogClose
            ref={closeButtonRef}
            aria-label={copy.closeDiagram}
            render={<button type="button" className="rk-table-tool" />}
          >
            <CloseIcon />
          </DialogClose>
        </div>
        <div role="status" className="rk-sr-only">
          {zoom === null ? "" : `${Math.round(zoom * 100)}%`}
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must
            be keyboard-focusable (WCAG 2.1.1 / axe scrollable-region-focusable). */}
        <section className="rk-diagram-scroll" aria-label={copy.diagram} tabIndex={0}>
          <img
            ref={imageRef}
            src={image.src}
            width={image.width}
            height={image.height}
            alt={image.alt}
            data-fit={zoom === null ? "" : undefined}
            style={imageStyle}
          />
        </section>
      </DialogContent>
    </Dialog>
  );
}
