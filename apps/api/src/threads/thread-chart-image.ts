import { renderPlotImage } from "@rakazo/adapters";
import { MessageBlock as MessageBlockSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PlotSpec } from "@rakazo/core/plot";
import type { PrismaClient } from "@rakazo/db";
import { storedMessageBlocks } from "@rakazo/db";

/** The largest chart image sent to a client; a bigger one is refused instead of streamed. */
const CHART_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

class ChartNotFoundError extends ClientError {
  constructor() {
    super("NOT_FOUND", "That chart is not available.", "chart_not_found");
    this.name = "ChartNotFoundError";
  }
}

class ChartTooLargeError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "That chart is too large to show as an image.", "chart_too_large");
    this.name = "ChartTooLargeError";
  }
}

/** One chart block of a message in the already authorized thread, drawn as a PNG. */
export async function renderThreadChartImage(
  prisma: PrismaClient,
  threadId: string,
  input: { messageId: string; blockIndex: number },
) {
  const message = await prisma.message.findFirst({
    where: { id: input.messageId, threadId },
    select: { id: true, blocks: true },
  });
  const stored = message ? storedMessageBlocks(message)[input.blockIndex] : undefined;
  const parsed = stored?.kind === "chart" ? MessageBlockSchema.safeParse(stored) : undefined;
  if (parsed?.data?.kind !== "chart") throw new ChartNotFoundError();
  const { png, width, height } = await renderPlotImage(
    parsed.data.spec as PlotSpec,
    parsed.data.data,
  );
  if (png.length > CHART_IMAGE_MAX_BYTES) throw new ChartTooLargeError();
  return { pngBase64: png.toString("base64"), width, height };
}
