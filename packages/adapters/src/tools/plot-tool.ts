import type { PlotSpec } from "@rakazo/core/plot";
import { assertPlotDataWithinLimits, renderPlotSpecToSvg } from "@rakazo/core/plot";

export * from "@rakazo/core/plot";

async function rasterize(svg: string) {
  // sharp is a native addon; load it only when an image is processed.
  const { default: sharp } = await import("sharp");
  return sharp(Buffer.from(svg), { density: 144 })
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** Rasterize a rendered plot SVG to an opaque PNG. The SVG's CSS background is
    not honored by all rasterizers, and a transparent chart is unreadable on
    dark chat themes, so the alpha channel is flattened onto white. */
export async function plotSvgToPng(svg: string): Promise<Buffer> {
  return (await rasterize(svg)).data;
}

/** A published chart block drawn as an opaque PNG, for clients that cannot run Observable Plot. */
export async function renderPlotImage(
  spec: PlotSpec,
  rows: unknown[],
): Promise<{ png: Buffer; width: number; height: number }> {
  const { JSDOM } = await import("jsdom");
  assertPlotDataWithinLimits(spec, rows);
  const svg = renderPlotSpecToSvg(spec, rows, new JSDOM("").window.document);
  const { data, info } = await rasterize(svg);
  return { png: data, width: info.width, height: info.height };
}
