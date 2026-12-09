/** What a researcher should know about a recording before using it. */
import { duration } from './draw';
import type { Recording } from './recording';

/** A stretch of the recording in which something is missing. */
export interface Gap {
  what: string;
  start: number;
  end: number;
  /** Only this sensor is affected. */
  sensor?: string;
  /** In a group: only this member is affected. */
  member?: string;
}

export interface Finding {
  text: string;
  /** Where to look: the longest one, if there are several. */
  at?: { start: number; end: number };
}

/** A row of `page.events` or `session.events`. */
type EventRow = [t: number, type: string, data: Record<string, unknown> | null];

/** Shorter interruptions aren't worth mentioning. */
const MIN_GAP_MS = 1000;

const SENSORS: Record<string, string> = {
  face: 'camera',
  page: 'page activity',
  pointer: 'pointer',
  keyboard: 'keyboard',
};
const nameOf = (sensor: unknown) => SENSORS[String(sensor)] ?? String(sensor);

/** Everything that interrupted the recording, in order. */
export async function findGaps(recording: Recording): Promise<Gap[]> {
  const { session, clock } = recording.manifest;
  const gaps: Gap[] = session.pauses.map((p) => ({
    what: 'Paused',
    start: p.startT,
    end: p.endT ?? recording.durationMs,
  }));
  for (const d of clock.discontinuities)
    if (d.kind === 'reload-gap')
      gaps.push({ what: 'Page reloaded', start: d.t - Math.max(0, d.magnitudeMs), end: d.t });

  // Nothing is recorded during a pause or a reload, so that time doesn't count twice.
  const stops = [...gaps];
  const away = (from: number, to: number) => {
    const start = Math.max(
      from,
      ...stops.filter((g) => g.start <= from && from < g.end).map((g) => g.end),
    );
    const end = Math.min(to, ...stops.filter((g) => g.start >= start).map((g) => g.start));
    gaps.push({ what: 'In another tab or window', start, end });
  };
  const page = await recording.table('page.events');
  let hidden = false;
  let blurred = false;
  let since: number | null = null;
  for (const [i, t] of page.times.entries()) {
    const [, type, data] = page.row(i) as EventRow;
    if (type === 'snapshot') {
      hidden = data?.visibility === 'hidden';
      blurred = data?.focused === false;
    } else if (type === 'visibility') hidden = data?.state === 'hidden';
    else if (type === 'blur') blurred = true;
    else if (type === 'focus') blurred = false;
    if (hidden || blurred) since ??= t;
    else if (since !== null) {
      away(since, t);
      since = null;
    }
  }
  if (since !== null) away(since, recording.durationMs);

  const camera = recording.manifest.streams.find((s) => s.name === 'face.frames');
  if (camera) {
    const frames = await recording.table('face.frames');
    const face = frames.numbers('face');
    const count = face.length;
    const longest = Math.max(MIN_GAP_MS, 3000 / (camera.nominalRateHz ?? 1));
    const stopped = [...gaps];
    let lost: number | null = null;
    for (let i = 0; i <= count; i++) {
      const t = frames.times[i] ?? recording.durationMs;
      const before = frames.times[i - 1] ?? 0;
      // The camera takes a moment to start, so the time before its first picture is no gap.
      const noPicture = t - before > longest && (i > 0 || count === 0);
      if (lost !== null && (face[i] !== 0 || noPicture)) {
        gaps.push({
          what: 'No face found',
          start: lost,
          end: noPicture ? before : t,
          sensor: 'face',
        });
        lost = null;
      }
      if (noPicture && !stopped.some((g) => g.start < t && g.end > before))
        gaps.push({ what: 'No picture from the camera', start: before, end: t, sensor: 'face' });
      if (face[i] === 0) lost ??= t;
    }
  }
  return gaps.filter((g) => g.end - g.start >= MIN_GAP_MS).sort((a, b) => a.start - b.start);
}

export async function check(recording: Recording, gaps: Gap[]): Promise<Finding[]> {
  const { session, clock, consent, streams, quality } = recording.manifest;
  const findings: Finding[] = [];
  if (session.status === 'incomplete')
    findings.push({ text: 'The participant didn’t reach the end of the study' });
  const declined = Object.keys(consent.decisions).filter((s) => consent.decisions[s] !== 'granted');
  if (declined.length)
    findings.push({ text: `Not allowed by the participant: ${declined.map(nameOf).join(', ')}` });
  if (recording.missing.length)
    findings.push({ text: `Missing or damaged: ${recording.missing.join(', ')}` });

  const times = (n: number) => (n === 1 ? 'once' : `${n} times`);
  for (const what of new Set(gaps.map((g) => g.what))) {
    const all = gaps.filter((g) => g.what === what);
    const total = all.reduce((sum, g) => sum + g.end - g.start, 0);
    findings.push({
      text: `${what}: ${times(all.length)}, ${duration(total)}`,
      at: all.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a)),
    });
  }
  for (const d of clock.discontinuities)
    if (d.kind === 'suspend')
      findings.push({
        text: `The computer or tab was asleep for ${duration(d.magnitudeMs)}`,
        at: { start: d.t, end: d.t },
      });

  const fps = quality?.face?.effectiveFps;
  const planned = streams.find((s) => s.name === 'face.frames')?.nominalRateHz;
  if (typeof fps === 'number' && planned && fps < planned * 0.7)
    findings.push({
      text: `The camera was slow: ${Math.round(fps)} frames per second instead of ${planned}`,
    });

  const problems: Record<string, (data: Record<string, unknown>) => string> = {
    sensor_failed: (d) => `Didn’t start: ${nameOf(d.sensor)} (${String(d.error)})`,
    storage_error: (d) => `The browser couldn’t store data: ${String(d.error)}`,
    row_rejected: (d) => `Some data in ${String(d.stream)} was rejected: ${String(d.reason)}`,
  };
  const events = await recording.table('session.events');
  events.times.forEach((t, i) => {
    const [, type, data] = events.row(i) as EventRow;
    const text = problems[type]?.(data ?? {});
    if (text && !findings.some((f) => f.text === text))
      findings.push({ text, at: { start: t, end: t } });
  });
  return findings;
}
