/** Prepares a recording for the researcher view. */
import { check, findGaps } from './check';
import type { Finding, Gap } from './check';
import { barStep, duration, firstAt } from './draw';
import type { Lane } from './draw';
import { tooLarge } from './recording';
import type { Recording } from './recording';

export interface Marker {
  t: number;
  name: string;
}

export interface Opened {
  recording: Recording;
  gaps: Gap[];
  findings: Finding[];
  markers: Marker[];
  lanes: Lane[];
}

/** The rows everyone wants to see first. Without a column: how often something happened. */
const USUAL: [stream: string, column: string | null, label: string][] = [
  ['face.quality', 'effective_fps', 'Camera pictures'],
  ['face.headpose', 'yaw', 'Head turned left or right'],
  ['pointer.move', null, 'Pointer movement'],
  ['keyboard.keystrokes', null, 'Keystrokes'],
  ['page.scroll', null, 'Scroll positions'],
];
const OWN_SENSORS = ['session', 'task', 'page', 'pointer', 'keyboard', 'face'];

const streamInfo = (recording: Recording, stream: string) =>
  recording.manifest.streams.find((s) => s.name === stream);

export function numberColumns(recording: Recording, stream: string): string[] {
  const info = streamInfo(recording, stream);
  if (!info || tooLarge(info)) return [];
  return info.columns
    .slice(1)
    .filter((c) => c.type === 'number' || c.type === 'integer')
    .map((c) => c.name);
}

export async function loadLane(
  recording: Recording,
  stream: string,
  column: string | null,
  label = column ? `${stream} ${column}` : stream,
): Promise<Lane> {
  const info = streamInfo(recording, stream);
  const table = await recording.table(stream);
  const interval = info?.stats.intervalMs?.p50;
  return {
    id: `${stream}:${column ?? ''}`,
    label,
    sensor: info?.sensor ?? '',
    unit: info?.columns.find((c) => c.name === column)?.unit ?? null,
    times: table.times,
    values: column === null ? null : table.numbers(column),
    // Streams without a rate only have a row when something changed.
    maxGapMs: info?.nominalRateHz && interval ? interval * 3 : Infinity,
  };
}

const UNITS: Record<string, string> = { deg: '°', Hz: ' per second', '1': '' };

/** What a row of the timeline shows at this moment, in words. */
export function valueAt(lane: Lane, t: number, spanMs: number): string {
  if (!lane.values) {
    const step = barStep(spanMs);
    const from = Math.floor(t / step) * step;
    const count = firstAt(lane.times, from + step) - firstAt(lane.times, from);
    return `${count} in ${duration(step)}`;
  }
  // The last value up to this moment.
  const i = firstAt(lane.times, t + 1e-6) - 1;
  const value = lane.values[i] ?? NaN;
  if (Number.isNaN(value) || t - (lane.times[i] ?? 0) > lane.maxGapMs) return 'nothing';
  const unit = lane.unit === null ? '' : (UNITS[lane.unit] ?? ` ${lane.unit}`);
  return `${value.toLocaleString('en', {
    maximumFractionDigits: 0,
    maximumSignificantDigits: 3,
    roundingPriority: 'morePrecision',
  })}${unit}`;
}

export async function open(recording: Recording): Promise<Opened> {
  const { streams } = recording.manifest;
  const others = streams
    .filter((s) => !OWN_SENSORS.includes(s.sensor))
    .map((s) => [s.name, numberColumns(recording, s.name)[0] ?? null, s.name] as const);
  const gaps = await findGaps(recording);
  const tasks = await recording.table('task.markers');
  const lanes = await Promise.all(
    [...USUAL, ...others]
      .filter(([stream]) => streams.some((s) => s.name === stream && s.stats.count))
      .map(([stream, column, label]) => loadLane(recording, stream, column, label)),
  );
  return {
    recording,
    gaps,
    // Last: by now it's known which files can't be read.
    findings: await check(recording, gaps),
    markers: Array.from(tasks.times, (t, i) => ({ t, name: String(tasks.row(i)[1]) })),
    lanes: lanes.filter((lane) => lane.times.length),
  };
}
