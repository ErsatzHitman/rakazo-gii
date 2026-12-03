/** Pure chart math shared by bot-built pages (page-kit) and charts drawn in chat replies. */

export const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Round tick steps (1, 2, 2.5 or 5 times a power of ten) covering the domain. */
export function niceStep(low: number, high: number, count = 4): number {
  const raw = (high - low) / count;
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= raw) ?? 10) * power;
}

const ROUND_TOPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** The next round value at or above the data, so the top gridline reads cleanly. */
function niceCeiling(value: number): number {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return (ROUND_TOPS.find((factor) => factor * power >= value - 1e-9 * power) ?? 10) * power;
}

/** Floor, middle and top: enough to read the scale without a ruler. */
export function valueScale(values: number[], floor?: number, ceiling?: number) {
  const low = finite(floor) ? floor : Math.min(0, ...values);
  let high = finite(ceiling) ? ceiling : Math.max(low, ...values);
  if (!finite(ceiling)) high = low + niceCeiling(high - low);
  if (!(high > low)) high = low + 1;
  // On a wide scale the middle is a whole number, so it reads 206 rather than 205.5; a
  // round top such as 25 keeps its exact middle, 12.5.
  const middle = (low + high) / 2;
  return { low, high, ticks: [low, high - low >= 100 ? Math.round(middle) : middle, high] };
}

const STANDARD: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };
const COMPACT: Intl.NumberFormatOptions = { notation: "compact", maximumFractionDigits: 1 };
const TINY: Intl.NumberFormatOptions = { notation: "standard", maximumSignificantDigits: 3 };
const SCIENTIFIC: Intl.NumberFormatOptions = {
  notation: "scientific",
  maximumSignificantDigits: 3,
};

/**
 * How a figure is written: rounded, compact once it is large, and in significant digits when it
 * is tiny so it stays distinct from zero. Returns one of a few shared objects, so a caller can
 * keep a formatter per result.
 */
export function numberFormatOptions(value: number): Intl.NumberFormatOptions {
  const magnitude = Math.abs(value);
  if (magnitude >= 100_000) return COMPACT;
  if (magnitude > 0 && magnitude < 0.01) return magnitude < 0.000001 ? SCIENTIFIC : TINY;
  return STANDARD;
}

/**
 * The unit beside a formatted figure. Currency symbols lead it, short scale and percent marks
 * follow it closely, and words ("ms", "users") follow after a space: $12, 40%, 80K, 120 ms. A
 * currency goes after any sign the locale puts first, including bidi marks and a true minus:
 * -$12, LRM then -$12 (he), U+2212 then $12 (sv).
 */
export function unitText(text: string, unit: string): string {
  if (/^\p{Sc}$/u.test(unit)) {
    const sign = /^[\u200E\u200F\u061C]*[-\u2212]/.exec(text)?.[0];
    return sign ? `${sign}${unit}${text.slice(sign.length)}` : `${unit}${text}`;
  }
  if (/^(?:%|\u2030|[kKMBT]|bn)$/.test(unit)) return `${text}${unit}`;
  return `${text} ${unit}`;
}

/** About how wide 12px tick text is, so the axis gutter fits its longest label. */
export const textWidth = (text: string, size = 12) => text.length * size * 0.55;

const TICK = { gap: 8, minLabel: 36 };

export function axisGutter(labels: string[]) {
  const widest = Math.max(TICK.minLabel - 2, ...labels.map((label) => textWidth(label) + 2));
  return Math.ceil(widest + 8 + TICK.gap);
}

/** Which x labels to print: every nth, always the last, never two crowded together. */
export function thinLabels(count: number, room: number, labelWidth: number, most = 6): number[] {
  if (count <= 0) return [];
  const fits = Math.max(2, Math.min(most, Math.floor(room / Math.max(labelWidth, 1))));
  const step = Math.max(1, Math.ceil(count / fits));
  const shown: number[] = [];
  for (let index = 0; index < count; index += step) shown.push(index);
  const last = count - 1;
  if (shown[shown.length - 1] !== last) {
    if (shown.length > 1 && last - shown[shown.length - 1]! < step * 0.75) shown.pop();
    shown.push(last);
  }
  return shown;
}

/**
 * Up to five evenly spaced x labels that do not touch, first and last always. Points without a
 * label are skipped, so a page labelling every other point still gets its labels spread out.
 * The chart's two end points draw inward, so every label is checked at the extent it is drawn at.
 */
export function lineLabels(labels: string[], x: (index: number) => number): number[] {
  const labelled = labels.flatMap((label, index) => (label ? [index] : []));
  const count = labelled.length;
  if (count < 3) return labelled;
  const extent = (index: number) => {
    const width = textWidth(labels[index] ?? "");
    const at = x(index);
    if (index === 0) return [at, at + width] as const;
    return index === labels.length - 1
      ? ([at - width, at] as const)
      : ([at - width / 2, at + width / 2] as const);
  };
  const last = count - 1;
  for (let step = Math.ceil(last / 4); step < last; step++) {
    const shown: number[] = [];
    for (let at = 0; at < last; at += step) shown.push(labelled[at]!);
    if (last - labelled.indexOf(shown[shown.length - 1]!) < step / 2) shown.pop();
    shown.push(labelled[last]!);
    if (shown.every((index, at) => at === 0 || extent(shown[at - 1]!)[1] + 8 <= extent(index)[0])) {
      return shown;
    }
  }
  return [labelled[0]!, labelled[last]!];
}

type Plotted = readonly (number | null | undefined)[];

/** Path through the finite values; a missing value breaks the line instead of bridging it. */
export function linePath(values: Plotted, x: (i: number) => number, y: (v: number) => number) {
  let path = "";
  let pen = false;
  values.forEach((value, index) => {
    if (!finite(value)) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
    pen = true;
  });
  return path;
}

/** A value with no finite neighbour draws no line segment, so it needs a dot to show. */
export const isolated = (values: Plotted, index: number) =>
  !finite(values[index - 1]) && !finite(values[index + 1]);
