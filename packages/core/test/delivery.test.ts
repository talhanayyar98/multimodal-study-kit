/** Delivery, withdrawal and sensor problems: everything a participant-facing UI has to recover from. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSession, httpSink, listStoredSessions, MemoryStore } from '../src/index.js';
import type { SensorState, SessionConfig, SessionProgress, Sink } from '../src/index.js';
import { fakeSensor, fakeTime } from './helpers.js';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A sink that fails until told otherwise. */
function flakySink(name = 'flaky') {
  const sink = {
    name,
    down: true,
    ended: 0,
    withdrawn: 0,
    onEnd() {
      sink.ended++;
      return sink.down ? Promise.reject(new Error('offline')) : Promise.resolve();
    },
    onWithdraw() {
      sink.withdrawn++;
      return sink.down ? Promise.reject(new Error('offline')) : Promise.resolve();
    },
  };
  return sink satisfies Sink;
}

function config(overrides: Partial<SessionConfig> = {}): SessionConfig {
  return {
    studyId: 'delivery',
    participantId: 'P1',
    storage: new MemoryStore(),
    timeSource: fakeTime().src,
    ...overrides,
  };
}

async function started(cfg: SessionConfig) {
  const session = await createSession(cfg);
  const granted = (cfg.sensors ?? []).map((s) => s.id);
  await session.consent({ textVersion: 'v1', granted });
  await session.start();
  return session;
}

describe('delivery', () => {
  it('retries only the sinks that failed, then deletes local data', async () => {
    const good = flakySink('good');
    good.down = false;
    const bad = flakySink('bad');
    const session = await started(config({ sinks: [good, bad] }));
    const first = await session.end();
    expect(first.sinks.map((s) => s.ok)).toEqual([true, false]);
    expect(first.localDataDeleted).toBe(false);

    expect((await session.retryDelivery()).sinks).toEqual([
      { name: 'bad', ok: false, error: 'offline' },
    ]);
    bad.down = false;
    expect(await session.retryDelivery()).toMatchObject({
      sinks: [{ name: 'bad', ok: true }],
      localDataDeleted: true,
    });
    expect([good.ended, bad.ended]).toEqual([1, 3]);
    await expect(session.retryDelivery()).rejects.toThrow(/already delivered/);
  });

  it('continues an interrupted delivery after a reload', async () => {
    const sink = flakySink();
    const cfg = config({ sinks: [sink] });
    const before = await started(cfg);
    before.mark('answer');
    await before.end();

    const after = await createSession(cfg);
    expect([after.id, after.state, after.resumed]).toEqual([before.id, 'ended', false]);
    sink.down = false;
    const result = await after.retryDelivery();
    expect(result.localDataDeleted).toBe(true);
    expect(result.manifest.session.status).toBe('completed');
    expect(result.manifest.streams.find((s) => s.name === 'task.markers')?.stats.count).toBe(1);

    expect((await createSession(cfg)).state).toBe('created');
  });

  it('finds sessions left behind in this browser and delivers or deletes them', async () => {
    const store = new MemoryStore();
    const sink = flakySink();
    const failed = await started(config({ storage: store, sinks: [sink] }));
    await failed.end();
    // Last saved long ago: the tab was closed. (The fake clock starts in November 2026.)
    const closed = await started(config({ storage: store, participantId: 'P2' }));
    const open = await started(
      config({ storage: store, participantId: 'P3', timeSource: fakeTime(1000, Date.now()).src }),
    );

    const list = async () => listStoredSessions({ storage: store, studyId: 'delivery' });
    expect((await list()).map((s) => [s.id, s.status])).toEqual([
      [failed.id, 'undelivered'],
      [closed.id, 'unfinished'],
    ]);
    expect(await listStoredSessions({ storage: store, studyId: 'other' })).toEqual([]);

    const statuses: string[] = [];
    const collect: Sink = {
      name: 'collect',
      onEnd(bundle) {
        statuses.push(bundle.manifest.session.status);
        return Promise.resolve();
      },
    };
    for (const s of await list()) await s.deliver([collect]);
    expect(statuses).toEqual(['completed', 'incomplete']);
    expect(await list()).toEqual([]);
    expect((await store.list()).map((r) => r.id)).toEqual([open.id]);
  });
});

describe('withdrawal', () => {
  it('stays pending until every sink deleted its copy, across reloads', async () => {
    const sink = flakySink();
    const cfg = config({ sinks: [sink] });
    const session = await started(cfg);
    expect((await session.withdraw()).sinks[0]?.ok).toBe(false);
    expect(session.withdrawalPending).toBe(true);

    const after = await createSession(cfg);
    expect([after.state, after.withdrawalPending]).toEqual(['withdrawn', true]);
    sink.down = false;
    expect((await after.withdraw()).sinks).toEqual([{ name: 'flaky', ok: true }]);
    expect(after.withdrawalPending).toBe(false);
    expect((await createSession(cfg)).withdrawalPending).toBe(false);
    expect(sink.withdrawn).toBe(2);
  });

  it('does not wait for a permission prompt the participant ignores', async () => {
    const camera = fakeSensor('camera');
    let signal: AbortSignal | undefined;
    camera.start = (ctx) => {
      signal = ctx.signal;
      return new Promise<void>(() => undefined);
    };
    const session = await createSession(config({ sensors: [camera] }));
    await session.consent({ textVersion: 'v1', granted: ['camera'] });
    const start = session.start();
    await vi.waitFor(() => {
      expect(session.sensors[0]?.status).toBe('starting');
    });
    await session.withdraw();
    expect(session.state).toBe('withdrawn');
    expect(signal?.aborted).toBe(true);
    expect((await start).failed).toHaveLength(1);
  });

  it('never hands rows to a sink after withdrawing', async () => {
    const seen: SessionProgress[] = [];
    const sink: Sink = { name: 'live', onProgress: (p) => void seen.push(p) };
    const store = new MemoryStore();
    const session = await started(config({ sinks: [sink], storage: store }));
    expect(seen.length).toBeGreaterThan(0);
    const before = seen.length;
    session.mark('secret');
    const flushing = session.flush();
    await Promise.all([session.withdraw(), flushing]);
    expect(seen).toHaveLength(before);
    expect(await store.list()).toEqual([]);
  });
});

describe('sensor status', () => {
  it('reports why a sensor failed and starts it again on request', async () => {
    const camera = fakeSensor('camera');
    const other = fakeSensor('other');
    const start = camera.start.bind(camera);
    camera.start = () => {
      throw Object.assign(new Error('camera permission denied'), { code: 'permission-denied' });
    };
    const session = await createSession(config({ sensors: [camera, other] }));
    const events: SensorState[] = [];
    session.on('sensor', (s) => events.push(s));
    expect(session.sensors.map((s) => s.status)).toEqual(['idle', 'idle']);
    await session.consent({ textVersion: 'v1', granted: ['camera'] });
    await session.start();
    expect(session.sensors).toMatchObject([
      { id: 'camera', status: 'failed', errorCode: 'permission-denied' },
      { id: 'other', status: 'declined', errorCode: null },
    ]);

    camera.start = start;
    expect(await session.restartSensor('camera')).toMatchObject({ status: 'running', error: null });
    expect(camera.ctx?.emit('camera.events', { t: 1, type: 'x', data: null })).toBe(true);
    expect(events.map((s) => `${s.id} ${s.status}`)).toEqual([
      'other declined',
      'camera starting',
      'camera failed',
      'camera starting',
      'camera running',
    ]);
    // Consent is still enforced.
    await expect(session.restartSensor('other')).rejects.toThrow(/agreed/);

    const { manifest } = await session.end();
    expect(manifest.sensors.find((s) => s.id === 'camera')?.enabled).toBe(true);
    expect(session.sensors[0]?.status).toBe('stopped');
  });

  it('keeps the sensor in the manifest when restarting a running one fails', async () => {
    const camera = fakeSensor('camera');
    const session = await started(config({ sensors: [camera] }));
    camera.start = () => {
      throw new Error('unplugged');
    };
    expect((await session.restartSensor('camera')).status).toBe('failed');
    const info = (await session.end()).manifest.sensors[0];
    expect(info?.enabled).toBe(true);
    expect(info?.notes).toContain('start failed: unplugged');
  });
});

describe('httpSink', () => {
  /** Answers with the given statuses in turn, then 204. */
  function server(...statuses: (number | 'offline')[]) {
    const calls: string[] = [];
    const fetch: typeof globalThis.fetch = (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${(url as string).replace(/[0-9a-f-]{36}/, 'ID')}`);
      const next = statuses.shift() ?? 204;
      if (next === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
      const body =
        next === 409 ? JSON.stringify({ missing: [{ stream: 'task.markers', seq: 0 }] }) : null;
      return Promise.resolve(new Response(body, { status: next }));
    };
    return { calls, fetch };
  }
  const run = async (s: ReturnType<typeof server>) => {
    const sink = httpSink({ url: '/api/', live: false, fetch: s.fetch, retryDelayMs: 1 });
    const session = await started(config({ sinks: [sink] }));
    session.mark('m');
    return { session, result: await session.end() };
  };
  const manifest = 'PUT /api/sessions/ID/manifest';

  it('retries temporary problems and sends what the server is missing', async () => {
    const s = server('offline', 503, 409, 204, 204);
    expect((await run(s)).result.localDataDeleted).toBe(true);
    expect(s.calls).toEqual([
      manifest,
      manifest,
      manifest,
      'POST /api/sessions/ID/parts',
      manifest,
    ]);
  });

  it('gives up on refusals at once, with a reason a researcher can act on', async () => {
    const s = server(404);
    expect((await run(s)).result.sinks[0]?.error).toBe(
      'the upload address was not found (404): check the URL',
    );
    expect(s.calls).toEqual([manifest]);
  });

  it('stops when the server keeps losing parts', async () => {
    const s = server(...Array.from({ length: 8 }, (_, i) => (i % 2 ? 204 : 409)));
    expect((await run(s)).result.sinks[0]?.error).toBe('the server keeps reporting missing data');
  });

  it('treats a session the server never heard of as deleted', async () => {
    const s = server(404);
    const sink = httpSink({ url: '/api', live: false, fetch: s.fetch });
    const session = await started(config({ sinks: [sink] }));
    expect((await session.withdraw()).sinks).toEqual([{ name: 'http', ok: true }]);
    expect(s.calls).toEqual(['DELETE /api/sessions/ID']);
  });
});
