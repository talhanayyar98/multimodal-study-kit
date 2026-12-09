/** Turns a part of a recording into SVG paths, and times into words. */

/** The drawing is this wide and high, and stretched to the size on the screen. */
export const WIDTH = 1000;
export const HEIGHT = 100;

/** One row of the timeline. */
export interface Lane {
  id: string;
  label: string;
  sensor: string;
  unit: string | null;
  times: Float64Array;
  /** Without values, the row shows how often something happened. */
  values: Float64Array | null;
  /** Values further apart aren't connected. Infinity: a value holds until the next one. */
  maxGapMs: number;
  /** In a group: whose row this is. */
  member?: string;
}

const STEPS = [
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500],
  ...[1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].map((s) => s * 1000),
];
/** The smallest round number of milliseconds that is at least this long. */
export const roundStep = (ms: number): number =>
  STEPS.find((s) => s >= ms) ?? Math.ceil(ms / 36e5) * 36e5;

/** Index of the first time at or after `t`. */
export function firstAt(times: Float64Array, t: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((times[middle] ?? 0) < t) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Horizontal position of time `t` in the drawing, when `start` to `end` is visible. */
const xOf = (t: number, start: number, end: number): number =>
  ((t - start) / (end - start)) * WIDTH;

/** Lowest and highest value. */
export function range(values: Float64Array): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const v of values) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return low <= high ? [low, high] : [0, 0];
}

/** How long one bar lasts when this much of the recording is visible. */
export const barStep = (spanMs: number): number => roundStep(spanMs / 120);

/** A line through the values. Long recordings have many per pixel: only their extremes show. */
export function linePath(lane: Lane, start: number, end: number): string {
  const { times, maxGapMs } = lane;
  const values = lane.values ?? new Float64Array();
  const [low, high] = range(values);
  const hold = maxGapMs === Infinity;
  let path = '';
  let before: number | null = null;
  const point = (i: number) => {
    const t = times[i] ?? 0;
    const value = values[i] ?? NaN;
    if (Number.isNaN(value)) {
      before = null;
      return;
    }
    const x = xOf(t, start, end).toFixed(1);
    // A little room, so that the line isn't cut off at its extremes.
    const y = (HEIGHT * (high > low ? 0.95 - ((value - low) / (high - low)) * 0.9 : 0.5)).toFixed(
      1,
    );
    const connected = before !== null && t - before <= maxGapMs * group;
    path += !connected ? `M${x} ${y}` : hold ? `H${x}V${y}` : `L${x} ${y}`;
    before = t;
  };

  const first = Math.max(0, firstAt(times, start) - 1);
  const last = Math.min(times.length - 1, firstAt(times, end));
  const group = Math.max(1, Math.floor((last - first) / WIDTH));
  // Groups start at the same rows wherever you scroll, so the line doesn't flicker.
  for (let i = first - (first % group); i <= last; i += group) {
    let min = i;
    let max = i;
    for (let j = i + 1; j < Math.min(i + group, times.length); j++) {
      const value = values[j] ?? NaN;
      if (value < (values[min] ?? NaN) || Number.isNaN(values[min])) min = j;
      if (value > (values[max] ?? NaN) || Number.isNaN(values[max])) max = j;
    }
    point(Math.min(min, max));
    if (min !== max) point(Math.max(min, max));
  }
  return hold && path ? `${path}H${WIDTH}` : path;
}

/** One bar per `step`, as high as the number of times in it. */
export function barPath(times: Float64Array, start: number, end: number, step: number): string {
  // The highest bar of the whole recording, so that heights stay the same while scrolling.
  const counts = new Map<number, number>();
  let highest = 1;
  for (const t of times) {
    const bar = Math.floor(t / step);
    const count = (counts.get(bar) ?? 0) + 1;
    counts.set(bar, count);
    if (count > highest) highest = count;
  }
  const width = (step / (end - start)) * WIDTH;
  let path = '';
  for (let bar = Math.floor(start / step); bar * step < end; bar++) {
    const count = counts.get(bar);
    if (!count) continue;
    const left = xOf(bar * step, start, end) + width * 0.15;
    path += `M${left.toFixed(1)} ${HEIGHT}V${(HEIGHT * (1 - count / highest)).toFixed(1)}h${(width * 0.7).toFixed(1)}V${HEIGHT}Z`;
  }
  return path;
}

/** Session time like 1:02, or 1:02.5 when less of the recording is visible. */
export function clock(ms: number, spanMs = Infinity): string {
  const digits = spanMs < 2000 ? 3 : spanMs < 20_000 ? 1 : 0;
  const unit = 10 ** (3 - digits);
  const s = (Math.floor(ms / unit + 1e-6) * unit) / 1000;
  const minutes = Math.floor(s / 60);
  const seconds = (s % 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0');
  return minutes < 60
    ? `${minutes}:${seconds}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${seconds}`;
}

/** A length of time, like 3 min 12 s. */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  const parts = [
    [Math.floor(s / 3600), 'h'],
    [Math.floor(s / 60) % 60, 'min'],
    [s % 60, 's'],
  ] as const;
  return parts.flatMap(([n, unit]) => (n ? [`${n} ${unit}`] : [])).join(' ');
}
