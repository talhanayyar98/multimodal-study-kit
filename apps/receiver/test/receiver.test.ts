/** The reference receiver, driven by the real `httpSink` over real HTTP. */
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { cp, readdir } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSession, httpSink, MemoryStore, timeServer } from '@mmstudykit/core';
import type { Session, SessionManifest, Sink } from '@mmstudykit/core';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSensor, schemaErrors } from '../../../packages/core/test/helpers.js';
import { createReceiver } from '../src/app.js';
import type { ReceiverOptions } from '../src/app.js';
import { splitRows } from '../src/rows.js';
import { SessionStore } from '../src/store.js';

let dataDir: string;
let server: Server;
let url: string;

async function serve(options: Partial<ReceiverOptions> = {}): Promise<void> {
  const app = express();
  app.use('/study', createReceiver({ dataDir, ...options }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/study`;
}

beforeEach(() => {
  // Node 26 has a real sessionStorage, which would carry one test's session into the next.
  vi.stubGlobal('sessionStorage', undefined);
  dataDir = mkdtempSync(join(tmpdir(), 'mmsk-receiver-'));
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
});

/** Uploads run in the background, and tests run next to whole browsers. */
const WAIT = { timeout: 15_000, interval: 20 };

const read = (...path: string[]) => readFileSync(join(dataDir, ...path), 'utf8');
const manifestOf = (id: string) =>
  JSON.parse(read(`session_${id}`, 'manifest.json')) as SessionManifest;

async function running(
  sink: Sink,
): Promise<{ session: Session; sensor: ReturnType<typeof fakeSensor> }> {
  const sensor = fakeSensor('alpha');
  const session = await createSession({
    studyId: 'upload-test',
    participantId: 'P1',
    sensors: [sensor],
    sinks: [sink],
    storage: new MemoryStore(),
  });
  await session.consent({ textVersion: 'v1', granted: ['alpha'] });
  await session.start();
  return { session, sensor };
}

const row = (t: number, value = t, label = 'x') => ({
  t,
  value,
  count: 1,
  flag: true,
  label,
  kind: 'a',
});

describe('receiver + httpSink', () => {
  it('stores a session uploaded while recording as a valid bundle', async () => {
    await serve();
    const { session, sensor } = await running(httpSink({ url, intervalMs: 20 }));
    for (let i = 0; i < 3; i++) {
      sensor.ctx?.emit('alpha.samples', row(i * 10, i, 'a "quoted"\nline'));
      await session.flush();
    }
    // Uploaded before the end: that's the point of live upload.
    await vi.waitFor(async () => {
      const parts = join(dataDir, '.incoming', session.id, 'parts', 'alpha.samples');
      expect(await readdir(parts)).toHaveLength(3);
    }, WAIT);

    session.mark('done', { n: 1 });
    const result = await session.end();
    expect(result).toMatchObject({ sinks: [{ name: 'http', ok: true }], localDataDeleted: true });

    const manifest = manifestOf(session.id);
    expect(schemaErrors(manifest)).toBe('');
    expect(manifest).toEqual(JSON.parse(JSON.stringify(result.manifest)));
    const csv = read(`session_${session.id}`, 'streams/alpha.samples.csv');
    expect(csv.split('\n')[0]).toBe('t,value,count,flag,label,kind');
    expect(splitRows(csv, true)).toHaveLength(4);
    expect(read(`session_${session.id}`, 'streams/task.markers.jsonl')).toContain('"done"');
    expect(await readdir(join(dataDir, '.incoming'))).toEqual([]);

    const out = process.env.MMSK_ROUNDTRIP_DIR;
    if (out)
      await cp(join(dataDir, `session_${session.id}`), join(out, 'receiver'), { recursive: true });
  });

  it('gets everything at the end when nothing was sent before, sorted where needed', async () => {
    await serve();
    const { session, sensor } = await running(httpSink({ url, live: false }));
    for (const t of [30, 10, 20]) {
      sensor.ctx?.emit('alpha.samples', row(t));
      await session.flush();
    }
    await session.end();
    const times = read(`session_${session.id}`, 'streams/alpha.samples.csv')
      .split('\n')
      .slice(1, -1)
      .map((l) => Number.parseFloat(l));
    expect(times).toEqual([10, 20, 30]);
    // Streams without rows still have a file, with a header for CSV.
    expect(read(`session_${session.id}`, 'streams/alpha.events.jsonl')).toBe('');
  });

  it('deletes everything on withdrawal, also afterwards, and refuses late uploads', async () => {
    await serve();
    const { session } = await running(httpSink({ url }));
    await session.end();
    expect(await readdir(dataDir)).toContain(`session_${session.id}`);
    const { sinks } = await session.withdraw();
    expect(sinks).toEqual([{ name: 'http', ok: true }]);
    expect(await readdir(dataDir)).not.toContain(`session_${session.id}`);
    const late = await fetch(`${url}/sessions/${session.id}/parts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parts: [{ stream: 'alpha.samples', seq: 0, text: 'x\n' }] }),
    });
    expect(late.status).toBe(410);
    expect(await readdir(join(dataDir, '.incoming'))).toEqual([]);
  });

  it('recovers a session whose participant closed the tab, with real statistics', async () => {
    await serve();
    const { session, sensor } = await running(httpSink({ url, intervalMs: 20 }));
    for (const t of [20, 10]) {
      sensor.ctx?.emit('alpha.samples', row(t));
      await session.flush();
    }
    const incoming = join(dataDir, '.incoming', session.id);
    await vi.waitFor(async () => {
      expect(await readdir(join(incoming, 'parts', 'alpha.samples'))).toHaveLength(2);
      expect(await readdir(incoming)).toContain('checkpoint.json');
    }, WAIT);

    const store = new SessionStore(dataDir, Infinity);
    expect(await store.recover(60_000)).toEqual([]); // Still arriving.
    await vi.waitFor(async () => {
      for (const e of await readdir(incoming, { recursive: true }))
        utimesSync(join(incoming, e), 0, 0);
      expect(await store.recover(60_000)).toEqual([session.id]);
    }, WAIT);
    const manifest = manifestOf(session.id);
    expect(schemaErrors(manifest)).toBe('');
    expect(manifest.session.status).toBe('incomplete');
    expect(manifest.streams.find((s) => s.name === 'alpha.samples')?.stats).toEqual({
      count: 2,
      firstT: 10,
      lastT: 20,
      intervalMs: null,
    });

    // The participant comes back after all: the full session replaces the recovered one.
    await session.end();
    expect(manifestOf(session.id).session.status).toBe('completed');
  });

  it('requires the token and only lets configured origins upload', async () => {
    await serve({ token: 'secret', origins: ['https://study.example'] });
    const refused = await running(httpSink({ url, attempts: 1 }));
    expect((await refused.session.end()).sinks[0]).toMatchObject({
      ok: false,
      error: 'the server refused the upload (401): check the token and the allowed origins',
    });
    const allowed = await running(
      httpSink({ url, headers: () => ({ authorization: 'Bearer secret' }) }),
    );
    expect((await allowed.session.end()).sinks[0]).toMatchObject({ ok: true });

    const preflight = (origin: string) =>
      fetch(`${url}/sessions/x/parts`, { method: 'OPTIONS', headers: { origin } });
    const ok = await preflight('https://study.example');
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://study.example');
    const other = await preflight('https://evil.example');
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('is the clock that puts a group on one timeline', async () => {
    await serve({ token: 'secret' });
    const headers = { authorization: 'Bearer secret' };
    const members = await Promise.all(
      ['driver', 'navigator'].map(async (role, i) => {
        const session = await createSession({
          studyId: 'pairs',
          participantId: `P${i + 1}`,
          group: { id: 'pair-01', role },
          referenceClock: timeServer({ url, headers }),
          sinks: [httpSink({ url, headers })],
          storage: new MemoryStore(),
        });
        await session.consent({ textVersion: 'v1', granted: [] });
        await session.start();
        return session;
      }),
    );
    // The first burst: 8 comparisons each.
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const session of members) await session.end();

    for (const [i, session] of members.entries()) {
      const manifest = manifestOf(session.id);
      expect(schemaErrors(manifest)).toBe('');
      expect(manifest.group).toEqual({ id: 'pair-01', role: i ? 'navigator' : 'driver' });
      expect(manifest.clock.reference).toEqual({ name: 'time-server', intervalMs: 30_000 });
      const rows = read(`session_${session.id}`, 'streams', 'clock.sync.csv')
        .trim()
        .split('\n')
        .slice(1)
        .map((r) => r.split(',').map(Number));
      expect(rows.length).toBeGreaterThanOrEqual(8);
      // Server and sessions share this process's clock, so the truth is known: the server's
      // time at session time t is the page's time origin plus t.
      const [segment] = manifest.clock.segments;
      const truth = (segment?.timeOrigin ?? 0) + (segment?.perfNow ?? 0);
      for (const [t = 0, reference = 0, rtt = 0] of rows) {
        expect(Math.abs(reference - t - truth)).toBeLessThanOrEqual(rtt / 2 + 0.002);
      }
    }

    const out = process.env.MMSK_ROUNDTRIP_DIR;
    if (out) {
      for (const [i, session] of members.entries())
        await cp(join(dataDir, `session_${session.id}`), join(out, `group-${i}`), {
          recursive: true,
        });
    }

    expect((await fetch(`${url}/time`)).status).toBe(401);
    const res = await fetch(`${url}/time`, { headers });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(((await res.json()) as { t: number }).t).toBeCloseTo(
      performance.timeOrigin + performance.now(),
      -2,
    );
  });

  it('refuses unsafe names, other sessions’ manifests and oversized sessions', async () => {
    await serve({ maxSessionBytes: 100 });
    const id = '11111111-2222-3333-4444-555555555555';
    const post = async (path: string, body: unknown, method = 'POST') =>
      (
        await fetch(`${url}${path}`, {
          method,
          headers: { 'content-type': 'application/json' },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        })
      ).status;
    const part = (stream: string, text = 'x') => ({ parts: [{ stream, seq: 0, text }] });
    expect(await post(`/sessions/${id}/parts`, part('../../evil'))).toBe(400);
    expect(await post('/sessions/..%2F..%2Fevil/parts', part('a.b'))).toBe(400);
    expect(await post(`/sessions/${id}/parts`, part('a.b', 'x'.repeat(101)))).toBe(413);
    expect(await post(`/sessions/${id}/parts`, '{ not json')).toBe(400);
    const manifest = { session: { id } };
    const file = { path: '../manifest.json', stream: 'a.b', header: '' };
    expect(await post(`/sessions/${id}/manifest`, { manifest, files: [file] }, 'PUT')).toBe(400);
    const other = { manifest: { session: { id: 'other' } }, files: [] };
    expect(await post(`/sessions/${id}/manifest`, other, 'PUT')).toBe(400);
  });
});
