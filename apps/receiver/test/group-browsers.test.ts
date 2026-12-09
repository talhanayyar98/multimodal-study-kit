/**
 * A group of three, one member per browser engine, on one clock: the receiver's.
 *
 * The test triggers markers and reads the server's clock just before and just after each, so the
 * true moment of every marker is known to lie in that window. With the session's own clock
 * comparisons (`clock.sync`), every marker must land inside its window. With MMSK_ROUNDTRIP_DIR
 * set, the bundles and the windows go to the Python tests, which check `load_group` the same way.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import type { SessionManifest } from '@mmstudykit/core';
import { build } from 'esbuild';
import express from 'express';
import { chromium, firefox, webkit } from 'playwright';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createReceiver } from '../src/app.js';

const here = dirname(fileURLToPath(import.meta.url));
/** The receiver's clock, as `GET /time` reads it. */
const serverNow = () => performance.timeOrigin + performance.now();

let dataDir: string;
let server: Server;
let origin: string;
const browsers: Browser[] = [];

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'mmsk-group-'));
  const bundle = await build({
    entryPoints: [join(here, 'group-page.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    logLevel: 'warning',
  });
  const script = bundle.outputFiles[0]?.text ?? '';
  const app = express();
  app.get('/', (_req, res) => {
    res.type('html').send(`<!doctype html><meta charset="utf-8"><script>${script}</script>`);
  });
  app.use('/study', createReceiver({ dataDir }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
  for (const browser of browsers) await browser.close();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
});

interface Tick {
  participant: string;
  i: number;
  /** The server's clock just before the marker was asked for, and just after. */
  before: number;
  after: number;
}

describe('a group across browsers', () => {
  it('lands every member’s markers where they happened', async () => {
    const members: { participant: string; page: Page; id: string }[] = [];
    for (const [participant, type] of [
      ['chromium', chromium],
      ['firefox', firefox],
      ['webkit', webkit],
    ] as const) {
      const browser = await type.launch();
      browsers.push(browser);
      const page = await browser.newPage();
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await page.goto(origin);
      const id = await page.evaluate(
        ([p, g]) =>
          (
            window as unknown as { member: { start: (p: string, g: string) => Promise<string> } }
          ).member.start(p, g),
        [participant, 'trio'] as const,
      );
      expect(problems).toEqual([]);
      members.push({ participant, page, id });
    }

    // Long enough for a few rounds of comparisons (every second here).
    const ticks: Tick[] = [];
    for (let i = 0; i < 12; i++) {
      for (const { participant, page } of members) {
        const before = serverNow();
        await page.evaluate(
          (n) => (window as unknown as { member: { mark: (n: number) => number } }).member.mark(n),
          i,
        );
        ticks.push({ participant, i, before, after: serverNow() });
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    for (const { page } of members) {
      const delivered = await page.evaluate(() =>
        (window as unknown as { member: { end: () => Promise<boolean> } }).member.end(),
      );
      expect(delivered).toBe(true);
    }

    for (const { participant, id } of members) {
      const folder = join(dataDir, `session_${id}`);
      const manifest = JSON.parse(
        readFileSync(join(folder, 'manifest.json'), 'utf8'),
      ) as SessionManifest;
      expect(manifest.group).toEqual({ id: 'trio' });
      const rows = (file: string) =>
        readFileSync(join(folder, 'streams', file), 'utf8')
          .trim()
          .split('\n');
      const sync = rows('clock.sync.csv')
        .slice(1)
        .map((r) => r.split(',').map(Number) as [number, number, number]);
      expect(sync.length).toBeGreaterThanOrEqual(8 + 3);
      // The simplest alignment there is: the offset of the quickest comparison.
      const [t0, reference0] = sync.reduce((best, row) => (row[2] < best[2] ? row : best));
      const offset = reference0 - t0;
      const markers = rows('task.markers.jsonl').map(
        (line) => JSON.parse(line) as { t: number; data: { i: number } },
      );
      expect(markers).toHaveLength(12);
      for (const marker of markers) {
        const tick = ticks.find((k) => k.participant === participant && k.i === marker.data.i);
        if (!tick) throw new Error('unknown tick');
        // Firefox and WebKit round performance.now() to 1 ms, so allow that much.
        expect(marker.t + offset).toBeGreaterThanOrEqual(tick.before - 1.5);
        expect(marker.t + offset).toBeLessThanOrEqual(tick.after + 1.5);
      }
    }

    const out = process.env.MMSK_ROUNDTRIP_DIR;
    if (out) {
      for (const { participant, id } of members)
        await cp(join(dataDir, `session_${id}`), join(out, `trio-${participant}`), {
          recursive: true,
        });
      writeFileSync(join(out, 'trio.ticks.json'), JSON.stringify(ticks));
    }
  });
});
