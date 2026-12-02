import { Dialog, DialogClose, DialogContent, DialogTitle } from "@rakazo/ui-web";
import type { CSSProperties } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { CloseIcon, ExpandIcon, FitIcon, ZoomInIcon, ZoomOutIcon } from "./icons";
import { useMarkdownCopy } from "./markdown-copy";
import type { mermaidSvgImage } from "./mermaid";

/** Shares of the diagram's natural width the zoom buttons step through. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3] as const;
const FIRST_ZOOM = ZOOM_STEPS[0];
const LAST_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? FIRST_ZOOM;

/** What the window fits the image to, from the size its box lays out at. */
function fitScaleOf(box: HTMLImageElement, natural: { width: number; height: number }) {
  if (!box.clientWidth || !box.clientHeight) return 1;
  return Math.min(box.clientWidth / natural.width, box.clientHeight / natural.height);
}

const MARGIN = 0.001;

/**
 * The step after `current` in `direction`. Fit can sit outside the steps, so with no step that way
 * the scale stays where it is rather than jumping the other way.
 */
export function steppedZoom(current: number, direction: 1 | -1): number {
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > current + MARGIN) ?? current;
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < current - MARGIN) ?? current;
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
  // The image mounts with the dialog, so its node is state for the fit measure below to follow.
  const [imageNode, setImageNode] = useState<HTMLImageElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  useLayoutEffect(() => {
    if (imageNode && zoom === null) setFitScale(fitScaleOf(imageNode, image));
  }, [imageNode, zoom, image]);

  const open = (next: boolean) => {
    setExpanded(next);
    setZoom(null);
  };
  const shownScale = () => {
    if (zoom !== null) return zoom;
    return imageNode ? fitScaleOf(imageNode, image) : fitScale;
  };
  const step = (direction: 1 | -1) => setZoom(steppedZoom(shownScale(), direction));

  const shown = zoom ?? fitScale;
  const atFirst = shown <= FIRST_ZOOM + MARGIN;
  const atLast = shown >= LAST_ZOOM - MARGIN;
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
            ref={setImageNode}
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
