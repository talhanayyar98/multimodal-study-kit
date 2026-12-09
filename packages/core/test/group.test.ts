import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClockSync } from '../src/clock-sync.js';
import { createSession, MemoryStore, timeServer } from '../src/index.js';
import type {
  ClockReading,
  ReferenceClock,
  SessionBundle,
  SessionConfig,
  SessionManifest,
  Sink,
} from '../src/index.js';
import { fakeSensor, fakeTime, schemaErrors } from './helpers.js';

// Node 26 has a real sessionStorage, which would carry one test's session into the next.
beforeEach(() => {
  vi.stubGlobal('sessionStorage', undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

type Time = ReturnType<typeof fakeTime>;

/** A reference clock that runs `offset` ms ahead of perf time; each exchange takes `rtt` ms. */
function fakeReference(time: Time, offset = 1_000_000, rtt = 4) {
  const reads: number[] = [];
  let failing: Error | null = null;
  const clock: ReferenceClock = {
    name: 'fake-server',
    read(stamp) {
      if (failing) return Promise.reject(failing);
      const sent = stamp();
      time.advance(rtt / 2);
      const reference = time.perf + offset;
      time.advance(rtt / 2);
      const reading: ClockReading = { sent, received: stamp(), reference };
      reads.push(sent);
      return Promise.resolve(reading);
    },
  };
  return {
    clock,
    reads,
    fail(error: Error | null) {
      failing = error;
    },
  };
}

/** Lets pending readings finish: each one is a few promise turns. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function readFile(bundle: SessionBundle, path: string): Promise<string> {
  const file = bundle.files.find((f) => f.path === path);
  if (!file) throw new Error(`no ${path}`);
  let text = '';
  for await (const piece of file.text()) text += piece;
  return text;
}

function setup(overrides: Partial<SessionConfig> = {}) {
  const time = fakeTime();
  const reference = fakeReference(time);
  const bundles: { manifest: SessionManifest; sync: string }[] = [];
  const sink: Sink = {
    name: 'capture',
    async onEnd(bundle) {
      const sync = bundle.files.some((f) => f.stream === 'clock.sync')
        ? await readFile(bundle, 'streams/clock.sync.csv')
        : '';
      bundles.push({ manifest: bundle.manifest, sync });
    },
  };
  const config: SessionConfig = {
    studyId: 'pairs',
    participantId: 'P1',
    group: { id: 'pair-07', role: 'driver' },
    referenceClock: reference.clock,
    sensors: [fakeSensor('alpha')],
    sinks: [sink],
    storage: new MemoryStore(),
    timeSource: time.src,
    ...overrides,
  };
  return { time, reference, bundles, config };
}

function syncRows(csv: string): number[][] {
  const [header, ...rows] = csv.trim().split('\n');
  expect(header).toBe('t,reference,rtt');
  return rows.map((r) => r.split(',').map(Number));
}

describe('groups', () => {
  it('records the group and every comparison with the reference clock', async () => {
    const { time, reference, bundles, config } = setup();
    const session = await createSession(config);
    await session.consent({ textVersion: 'v1', granted: ['alpha'] });
    await session.start();
    await settle();
    expect(reference.reads).toHaveLength(8);
    time.advance(1000);
    await session.end();

    const [bundle] = bundles;
    if (!bundle) throw new Error('nothing delivered');
    expect(schemaErrors(bundle.manifest)).toBe('');
    expect(bundle.manifest.group).toEqual({ id: 'pair-07', role: 'driver' });
    expect(bundle.manifest.clock.reference).toEqual({ name: 'fake-server', intervalMs: 30_000 });
    const info = bundle.manifest.streams.find((s) => s.name === 'clock.sync');
    expect(info).toMatchObject({ sensor: 'clock', kind: 'events', format: 'csv' });
    expect(info?.stats.count).toBe(8);

    const rows = syncRows(bundle.sync);
    expect(rows).toHaveLength(8);
    for (const [t, ref, rtt] of rows) {
      expect(rtt).toBe(4);
      // The reference read 1,000,000 ms ahead of perf time, midway through the exchange.
      expect((ref ?? 0) - (t ?? 0)).toBe(1_000_000 + 1000);
    }
  });

  it('compares nothing while paused, and again on resuming', async () => {
    const { time, reference, bundles, config } = setup({ syncIntervalMs: 1000 });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const session = await createSession(config);
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    await settle();
    vi.advanceTimersByTime(1000);
    await settle();
    expect(reference.reads).toHaveLength(8 + 3);

    session.pause();
    vi.advanceTimersByTime(5000);
    await settle();
    expect(reference.reads).toHaveLength(11);

    time.advance(100);
    session.resume();
    await settle();
    expect(reference.reads).toHaveLength(19);
    await session.end();
    vi.advanceTimersByTime(5000);
    await settle();
    expect(reference.reads).toHaveLength(19);
    expect(syncRows(bundles[0]?.sync ?? '')).toHaveLength(19);
  });

  it('warns once when the reference clock fails, and keeps trying', async () => {
    const { reference, config } = setup({ syncIntervalMs: 1000 });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    reference.fail(new Error('offline'));
    const session = await createSession(config);
    const warnings: string[] = [];
    session.on('warning', (w) => warnings.push(w.message));
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    await settle();
    vi.advanceTimersByTime(1000);
    await settle();
    expect(warnings).toEqual(['could not read the reference clock: offline']);
    reference.fail(null);
    vi.advanceTimersByTime(1000);
    await settle();
    expect(reference.reads).toHaveLength(3);
    await session.end();
  });

  it('works without a reference clock: aligned by the wall clock later', async () => {
    const { bundles, config } = setup();
    delete config.referenceClock;
    const session = await createSession(config);
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    await session.end();
    const manifest = bundles[0]?.manifest;
    expect(manifest?.group).toEqual({ id: 'pair-07', role: 'driver' });
    expect(manifest?.clock.reference).toBeUndefined();
    expect(manifest?.streams.map((s) => s.name)).not.toContain('clock.sync');
    expect(schemaErrors(manifest)).toBe('');
  });

  it('leaves the group out of sessions that have none', async () => {
    const { bundles, config } = setup();
    delete config.group;
    const session = await createSession(config);
    expect(session.describe().group).toBeNull();
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    await session.end();
    expect(bundles[0]?.manifest).not.toHaveProperty('group');
  });

  it('tells participants what being in a group means, in their language', async () => {
    const { config } = setup();
    const session = await createSession(config);
    const en = session.describe('en');
    expect(en.group).toMatch(/only your own data is deleted/);
    expect(en.text.startsWith(en.group ?? '-')).toBe(true);
    expect(session.describe('fi').group).toMatch(/vain omat tietosi poistetaan/);
  });

  it.each([
    [{ group: { id: 'pair 7' } }, /group\.id/],
    [{ group: { id: 'p7', role: '' } }, /group\.role/],
    [
      { referenceClock: { name: 'Server', read: () => Promise.reject(new Error()) } },
      /referenceClock/,
    ],
    [{ syncIntervalMs: 10 }, /syncIntervalMs/],
    [{ sensors: [fakeSensor('clock')] }, /reserved/],
  ] as [Partial<SessionConfig>, RegExp][])(
    'refuses a wrong configuration: %o',
    async (overrides, error) => {
      const { config } = setup(overrides);
      await expect(createSession(config)).rejects.toThrow(error);
    },
  );
});

describe('ClockSync', () => {
  it('stops a round at the first failure, and cancels a reading on stop()', async () => {
    let calls = 0;
    let release: (() => void) | null = null;
    const rows: number[][] = [];
    const failures: unknown[] = [];
    const reference: ReferenceClock = {
      name: 'x',
      read(_stamp, signal) {
        calls++;
        if (calls === 2) return Promise.reject(new Error('lost'));
        return new Promise((resolve, reject) => {
          release = () => {
            resolve({ sent: 10, received: 14, reference: 5 });
          };
          signal.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        });
      },
    };
    const sync = new ClockSync(
      reference,
      () => 0,
      (r) => rows.push(r),
      (e) => failures.push(e),
    );
    sync.start();
    (release as (() => void) | null)?.();
    await sync.settled();
    expect(rows).toEqual([[12, 5, 4]]);
    expect(failures).toHaveLength(1);
    expect(calls).toBe(2);

    sync.again();
    sync.stop();
    (release as (() => void) | null)?.();
    await sync.settled();
    expect(rows).toHaveLength(1);
    expect(failures).toHaveLength(1);
  });

  it('refuses a reading that ends before it began', async () => {
    const failures: unknown[] = [];
    const sync = new ClockSync(
      { name: 'x', read: () => Promise.resolve({ sent: 10, received: 9, reference: 1 }) },
      () => 0,
      () => undefined,
      (e) => failures.push(e),
    );
    sync.start();
    await sync.settled();
    sync.stop();
    expect(String(failures[0])).toMatch(/impossible/);
  });
});

describe('timeServer', () => {
  it('asks GET /time, and times only the request', async () => {
    let now = 100;
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    const clock = timeServer({
      url: 'https://lab.example/api/',
      headers: () => {
        now += 50; // fetching a token mustn't count as part of the exchange
        return Promise.resolve({ authorization: 'Bearer x' });
      },
      fetch: (url, init) => {
        requests.push({ url: url instanceof Request ? url.url : url.toString(), init });
        now += 6;
        return Promise.resolve(Response.json({ t: 1_765_000_000_000.5 }));
      },
    });
    const reading = await clock.read(() => now, new AbortController().signal);
    expect(reading).toEqual({ sent: 150, received: 156, reference: 1_765_000_000_000.5 });
    expect(requests[0]?.url).toBe('https://lab.example/api/time');
    expect(requests[0]?.init).toMatchObject({
      cache: 'no-store',
      headers: { authorization: 'Bearer x' },
    });
  });

  it.each([
    [new Response('nope', { status: 503 }), /503/],
    [Response.json({ time: 5 }), /without a time/],
  ])('fails on a wrong answer', async (response, error) => {
    const clock = timeServer({ url: 'https://x', fetch: () => Promise.resolve(response) });
    await expect(clock.read(() => 0, new AbortController().signal)).rejects.toThrow(error);
  });
});
