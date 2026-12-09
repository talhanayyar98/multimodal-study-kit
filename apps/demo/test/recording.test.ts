/** Reading recordings, and what the researcher view says about them. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SessionManifest, StreamInfo } from '@mmstudykit/core';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { barPath, clock, duration, linePath } from '../lib/draw';
import { findGroups, openGroup } from '../lib/group';
import type { Lane } from '../lib/draw';
import { open, valueAt } from '../lib/open';
import { findRecordings } from '../lib/recording';
import type { Files } from '../lib/recording';

const fixtures = join(import.meta.dirname, '../../../spec/fixtures');

function fixture(name: string, folder = name): Files {
  const files: Files = new Map();
  for (const entry of readdirSync(join(fixtures, name), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(folder + path.slice(join(fixtures, name).length), new Blob([readFileSync(path)]));
  }
  return files;
}

async function zip(files: Files): Promise<Blob> {
  const entries = await Promise.all(
    Array.from(files, async ([path, file]) => [path, strToU8(await file.text())] as const),
  );
  return new Blob([new Uint8Array(zipSync(Object.fromEntries(entries)))]);
}

/** A session of one minute. Streams: name → rows, with t first. */
function session(
  streams: Record<string, { columns: string[]; rows: unknown[][]; rate?: number }>,
  change: (manifest: SessionManifest) => void = () => undefined,
): Files {
  const manifest = JSON.parse(
    readFileSync(join(fixtures, 'minimal/manifest.json'), 'utf8'),
  ) as SessionManifest;
  manifest.session.durationMs = 60_000;
  manifest.consent.decisions = { pointer: 'granted' };
  const files: Files = new Map();
  manifest.streams = Object.entries(streams).map(([name, { columns, rows, rate }]): StreamInfo => {
    const format = /events|markers/.test(name) ? 'jsonl' : 'csv';
    const text =
      format === 'csv'
        ? [columns, ...rows].map((row) => `${row.join(',')}\n`).join('')
        : rows
            .map((r) => `${JSON.stringify(Object.fromEntries(columns.map((c, i) => [c, r[i]])))}\n`)
            .join('');
    files.set(`s/streams/${name}`, new Blob([text]));
    return {
      name,
      sensor: name.split('.')[0] ?? '',
      kind: 'samples',
      format,
      file: `streams/${name}`,
      nominalRateHz: rate ?? null,
      timestampSource: '',
      columns: columns.map((c) => ({ name: c, type: 'number', unit: null, description: '' })),
      stats: {
        count: rows.length,
        firstT: null,
        lastT: null,
        intervalMs: rate
          ? { mean: 0, sd: 0, p50: 1000 / rate, p95: 1000 / rate, max: 1000 / rate }
          : null,
      },
    };
  });
  change(manifest);
  files.set('s/manifest.json', new Blob([JSON.stringify(manifest)]));
  return files;
}

async function opened(files: Files) {
  const [recording] = await findRecordings(files);
  if (!recording) throw new Error('no recording');
  return open(recording);
}

describe('reading', () => {
  it('finds one recording in a folder or a zip', async () => {
    const folder = fixture('minimal', 'session_1');
    const inZip: Files = new Map([['data.zip', await zip(folder)]]);
    for (const [files, source] of [
      [folder, 'session_1'],
      [inZip, 'data.zip'],
    ] as const) {
      const [recording, ...others] = await findRecordings(files);
      expect(others).toEqual([]);
      expect(recording?.source).toBe(source);
      const table = await recording?.table('pointer.move');
      expect(table?.times.slice(0, 2)).toEqual(Float64Array.of(1000, 1016.5));
      expect(table?.row(1)).toEqual(['1016.500', '418.0', '302.5', 'mouse', '1', '0', '1']);
      const markers = await recording?.table('task.markers');
      expect(markers?.row(1)).toEqual([4210.9, 'response', 'api', { itemId: 3, choice: 'B' }]);
      expect((await recording?.table('face.frames'))?.times).toHaveLength(0);
    }
  });

  it('finds every recording of a study, next to other files', async () => {
    const files: Files = new Map([
      ...fixture('withdrawn', 'data/b'),
      ...fixture('minimal', 'data/a'),
      ['data/c.zip', await zip(fixture('minimal', 'x'))],
      ['data/website/manifest.json', new Blob(['{"name":"An app"}'])],
      ['__MACOSX/data/manifest.json', new Blob(['\0\0'])],
    ]);
    const found = await findRecordings(files);
    expect(found.map((r) => r.manifest.session.participantId).sort()).toEqual([
      'P001',
      'P001',
      'P002',
    ]);
  });

  it('reads quoted values', async () => {
    const columns = ['t', 'said', 'score'];
    const rows = [
      [1, '"a, ""b""\nc"', 5],
      [2, '', ''],
      [3, 'd', '-0.5'],
    ];
    const [recording] = await findRecordings(session({ 'own.words': { columns, rows } }));
    const table = await recording?.table('own.words');
    expect(table?.row(0)).toEqual(['1', 'a, "b"\nc', '5']);
    expect(table?.numbers('score')).toEqual(Float64Array.of(5, NaN, -0.5));
  });

  it('says what’s wrong with files it can’t read', async () => {
    const photo: Files = new Map([['photo.jpg', new Blob(['x'])]]);
    await expect(findRecordings(photo)).rejects.toThrow('There’s no recording in there');
    const broken: Files = new Map([['a.zip', (await zip(fixture('minimal'))).slice(0, 900)]]);
    await expect(findRecordings(broken)).rejects.toThrow('a.zip is damaged');
    const newer = session({}, (m) => (m.schemaVersion = '1.0.0'));
    await expect(findRecordings(newer)).rejects.toThrow('has format 1.0.0');
  });
});

describe('what to check', () => {
  it('finds nothing in a good recording', async () => {
    expect((await opened(session({}))).findings).toEqual([]);
  });

  it('finds interruptions, and counts each moment once', async () => {
    const page = { columns: ['t', 'type', 'data'] };
    const { gaps, findings } = await opened(
      session(
        {
          'page.events': {
            ...page,
            rows: [
              [0, 'snapshot', { visibility: 'visible', focused: true }],
              [5000, 'blur', null],
              [5002, 'visibility', { state: 'hidden' }],
              [8000, 'visibility', { state: 'visible' }],
              [8001, 'focus', null],
              [9000, 'blur', null],
              [9200, 'focus', null], // Too short to mention.
              [19_000, 'blur', null], // Away when the pause began.
              [40_100, 'visibility', { state: 'hidden' }], // The reload itself.
              [44_000, 'snapshot', { visibility: 'visible', focused: true }],
            ],
          },
        },
        (m) => {
          m.session.pauses = [{ startT: 20_000, endT: 30_000 }];
          m.clock.discontinuities = [
            { t: 44_000, kind: 'reload-gap', magnitudeMs: 4000 },
            { t: 50_000, kind: 'suspend', magnitudeMs: 600_000 },
          ];
        },
      ),
    );
    expect(gaps).toEqual([
      { what: 'In another tab or window', start: 5000, end: 8001 },
      { what: 'In another tab or window', start: 19_000, end: 20_000 },
      { what: 'Paused', start: 20_000, end: 30_000 },
      { what: 'Page reloaded', start: 40_000, end: 44_000 },
    ]);
    expect(findings.map((f) => f.text)).toEqual([
      'In another tab or window: 2 times, 4 s',
      'Paused: once, 10 s',
      'Page reloaded: once, 4 s',
      'The computer or tab was asleep for 10 min',
    ]);
    expect(findings[0]?.at).toMatchObject({ start: 5000 });
  });

  it('finds out whether the camera saw someone', async () => {
    // 10 pictures per second from second 3 on. No face in seconds 10–15, no picture from 40 on.
    const rows = Array.from({ length: 370 }, (_, i) => 3000 + i * 100).map((t) => [
      t,
      t >= 10_000 && t < 15_000 ? 0 : 1,
    ]);
    const frames = { columns: ['t', 'face'], rows, rate: 10 };
    const { gaps, findings } = await opened(
      session({ 'face.frames': frames }, (m) => (m.quality = { face: { effectiveFps: 6.2 } })),
    );
    expect(gaps).toEqual([
      { what: 'No face found', start: 10_000, end: 15_000, sensor: 'face' },
      { what: 'No picture from the camera', start: 39_900, end: 60_000, sensor: 'face' },
    ]);
    expect(findings.at(-1)?.text).toBe('The camera was slow: 6 frames per second instead of 10');
    const never = await opened(session({ 'face.frames': { ...frames, rows: [] } }));
    expect(never.findings.map((f) => f.text)).toEqual(['No picture from the camera: once, 1 min']);
  });

  it('lists what wasn’t recorded, and errors', async () => {
    const files = session(
      {
        'pointer.move': { columns: ['t', 'x'], rows: [[1, 2]] },
        'task.markers': { columns: ['t', 'name'], rows: [[1, 'go']] },
        'session.events': {
          columns: ['t', 'type', 'data'],
          rows: [
            [5, 'sensor_failed', { sensor: 'face', error: 'NotReadableError' }],
            [6, 'row_rejected', { stream: 'own.x', reason: 'too big' }],
            [7, 'row_rejected', { stream: 'own.x', reason: 'too big' }],
          ],
        },
      },
      (m) => {
        m.session.status = 'incomplete';
        m.consent.decisions = { face: 'granted', keyboard: 'declined' };
      },
    );
    files.delete('s/streams/pointer.move');
    files.set('s/streams/task.markers', new Blob(['{"t":1,"na']));
    expect((await opened(files)).findings.map((f) => f.text)).toEqual([
      'The participant didn’t reach the end of the study',
      'Not allowed by the participant: keyboard',
      'Missing or damaged: pointer.move, task.markers',
      'Didn’t start: camera (NotReadableError)',
      'Some data in own.x was rejected: too big',
    ]);
  });
});

describe('groups', () => {
  /** The server's clock reads `offset` more than this member's session clock: B started 2 s later. */
  const OFFSET = { A: 1_000_000, B: 1_002_000, C: 1_000_500 };
  /** Everyone hears a beep when the server's clock reads 1,005,000. */
  const BEEP = 1_005_000;

  function member(
    who: keyof typeof OFFSET,
    options: { sync?: boolean; wallError?: number; left?: boolean } = {},
  ): Files {
    const offset = OFFSET[who];
    const sync = options.sync ?? true;
    const files = session(
      {
        'task.markers': {
          columns: ['t', 'name', 'source', 'data'],
          rows: [[BEEP - offset, 'beep', 'api', null]],
        },
        ...(sync && {
          // Quick answers are right to within half their round trip; the slow one is far off.
          'clock.sync': {
            columns: ['t', 'reference', 'rtt'],
            rows: [
              [100, 100 + offset + 0.4, 0.8],
              [200, 200 + offset - 0.2, 0.8],
              [300, 300 + offset + 40, 90],
            ],
          },
        }),
      },
      (m) => {
        m.session.participantId = who;
        m.session.id = who;
        if (options.left) m.session.status = 'withdrawn';
        m.group = { id: 'pair-1', ...(who === 'A' && { role: 'driver' }) };
        if (sync) m.clock.reference = { name: 'time-server', intervalMs: 30_000 };
        m.clock.anchors = [
          { segment: 0, t: 0, wallClockMs: offset + (options.wallError ?? 0), perfNow: 0 },
        ];
      },
    );
    return new Map([...files].map(([path, file]) => [path.replace(/^s\//, `${who}/`), file]));
  }

  async function group(...members: Files[]) {
    const found = findGroups(await findRecordings(new Map(members.flatMap((m) => [...m]))));
    expect(found).toHaveLength(1);
    return openGroup(found[0] ?? { id: '', recordings: [] });
  }

  it('lines members up by the server’s clock', async () => {
    const g = await group(member('B'), member('A'));
    expect(g.id).toBe('pair-1');
    expect(g.by).toBe('time-server');
    expect(g.members.map((m) => [m.participantId, m.role])).toEqual([
      ['A', 'driver'],
      ['B', null],
    ]);
    for (const e of g.events) {
      expect(e.markers.map((m) => m.name)).toEqual(['beep']);
      expect(e.markers[0]?.t).toBeCloseTo(BEEP - OFFSET.A, 0);
    }
    expect(g.events.map((e) => e.label)).toEqual([
      'A · Events in the task',
      'B · Events in the task',
    ]);
  });

  it('falls back to each computer’s clock, and says so', async () => {
    const g = await group(
      member('A', { sync: false }),
      member('B', { sync: false, wallError: 30 }),
    );
    expect(g.by).toBe('wall-clock');
    expect(g.events[1]?.markers[0]?.t).toBeCloseTo(BEEP - OFFSET.A + 30, 6);
  });

  it('needs two members who stayed', async () => {
    const recordings = await findRecordings(
      new Map([...member('A'), ...member('B', { left: true })]),
    );
    expect(findGroups(recordings)).toEqual([]);
    const g = await group(member('A'), member('B', { left: true }), member('C'));
    expect(g.members.map((m) => m.participantId)).toEqual(['A', 'C']);
    expect(g.left).toEqual(['B']);
  });
});

describe('drawing', () => {
  const lane = (times: number[], values: number[] | null, maxGapMs = Infinity): Lane => ({
    ...{ id: '', label: '', sensor: '', unit: 'deg' },
    times: Float64Array.from(times),
    values: values && Float64Array.from(values),
    maxGapMs,
  });

  it('connects neighbours, but not across a gap', () => {
    const path = linePath(lane([0, 100, 200, 800, 900], [0, 1, 0, 1, 0], 300), 0, 1000);
    expect(path).toBe('M0.0 95.0L100.0 5.0L200.0 95.0M800.0 5.0L900.0 95.0');
    // Streams without a rate: a value holds until the next one.
    expect(linePath(lane([0, 500], [0, 1]), 0, 1000)).toBe('M0.0 95.0H500.0V5.0H1000');
  });

  it('keeps a single outlier among a million values', () => {
    const values = new Array<number>(1_000_000).fill(0);
    values[654_321] = 1;
    const path = linePath(lane([...values.keys()], values, 10), 0, 1_000_000);
    expect(path).toContain('L654.3 5.0');
    expect(path.length).toBeLessThan(50_000);
  });

  it('draws one bar per step, relative to the busiest', () => {
    const times = Float64Array.of(10, 20, 30, 40, 510);
    expect(barPath(times, 0, 1000, 500)).toBe('M75.0 100V0.0h350.0V100ZM575.0 100V75.0h350.0V100Z');
  });

  it('says what happened at a moment', () => {
    expect(valueAt(lane([0, 100], [1.234, 12345.6], 300), 250, 1000)).toBe('12,346°');
    expect(valueAt(lane([0, 100], [1.234, 5], 300), 50, 1000)).toBe('1.23°');
    expect(valueAt(lane([0, 100], [1, 5], 300), 500, 1000)).toBe('nothing');
    expect(valueAt(lane([0, 100, 5000], null), 50, 60_000)).toBe('2 in 500 ms');
  });

  it('writes times the way people do', () => {
    expect([clock(0), clock(62_900), clock(3_723_000)]).toEqual(['0:00', '1:02', '1:02:03']);
    expect([clock(62_900, 10_000), clock(1234.5, 500)]).toEqual(['1:02.9', '0:01.234']);
    expect([400, 4000, 192_000, 3_600_000].map(duration)).toEqual([
      '400 ms',
      '4 s',
      '3 min 12 s',
      '1 h',
    ]);
  });
});
