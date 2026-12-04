/**
 * The whole demo, end to end: the exported site under its strict Content-Security-Policy, the
 * participant's way through it, and uploads to the real receiver.
 *
 * Also the privacy guarantee for a complete study (PLAN.md §5): nothing contacts another server,
 * no picture is stored or uploaded, and nothing typed is in the data.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createReceiver } from '@mmstudykit/receiver';
import axe from 'axe-core';
import express from 'express';
import { chromium, firefox, webkit } from 'playwright';
import type { Browser, BrowserType, LaunchOptions, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { schemaErrors } from '../../../packages/core/test/helpers.js';
import { binaryMarkers, imageFindings, storedData } from '../../../packages/face/e2e/scan.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(join(tmpdir(), 'mmsk-demo-'));
let server: Server;
let origin: string;
/** When false, the upload server can't be reached. */
let online = true;

beforeAll(async () => {
  execFileSync('pnpm', ['run', 'build'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      OUT_DIR: '.e2e',
      NEXT_PUBLIC_UPLOAD_URL: '/api',
    },
  });
  const app = express();
  app.use('/api', (_req, res, next) => {
    if (online) next();
    else res.destroy();
  });
  app.use('/api', createReceiver({ dataDir }));
  app.use(express.static(join(root, '.e2e')));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(join(root, '.e2e'), { recursive: true, force: true });
});

interface Engine {
  name: string;
  type: BrowserType;
  /** Playwright has no fake camera for WebKit: there, the participant doesn't allow the camera. */
  camera: boolean;
  launch: LaunchOptions;
}

const engines: Engine[] = [
  {
    name: 'chromium',
    type: chromium,
    camera: true,
    launch: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  {
    name: 'firefox',
    type: firefox,
    camera: true,
    launch: {
      firefoxUserPrefs: {
        'media.navigator.streams.fake': true,
        'media.navigator.permission.disabled': true,
      },
    },
  },
  { name: 'webkit', type: webkit, camera: false, launch: {} },
];

async function accessible(page: Page): Promise<void> {
  await page.evaluate(axe.source);
  const found = await page.evaluate(async () => {
    const { violations } = await (window as unknown as { axe: typeof axe }).axe.run();
    return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
  });
  expect(found).toEqual([]);
}

/** Every file the receiver holds for finished sessions: path → text. */
function received(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dataDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path.slice(dataDir.length + 1)] = readFileSync(path, 'utf8');
  }
  return files;
}

describe.each(engines)('demo study ($name)', ({ type, camera, launch }) => {
  let browser: Browser;
  let page: Page;
  let problems: string[];
  let escaped: string[];

  beforeAll(async () => {
    browser = await type.launch(launch);
  });
  afterAll(async () => {
    await browser.close();
  });
  afterEach(() => {
    online = true;
    for (const name of readdirSync(dataDir)) rmSync(join(dataDir, name), { recursive: true });
  });

  async function open(path: string): Promise<void> {
    const context = await browser.newContext();
    problems = [];
    escaped = [];
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      escaped.push(url);
      return route.abort();
    });
    page = await context.newPage();
    // Not problems: MediaPipe's log lines, the server naming the parts it still needs, and WebKit's
    // words for an upload that a reload cut off (the API is on the page's own origin).
    const expected = /INFO:|status of 409|due to access control checks/;
    const report = (text: string) => {
      if (!expected.test(text)) problems.push(text);
    };
    page.on('pageerror', (e) => {
      report(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error') report(m.text());
    });
    await page.goto(origin + path);
  }

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const title = (name: string) => page.getByRole('heading', { name, level: 1, exact: true });

  async function toTask(): Promise<void> {
    if (camera) await page.getByLabel('Allow everything below').check();
    else
      for (const name of ['Page activity', 'Mouse, touch and pen', 'Keyboard timing'])
        await page.getByLabel(name).check();
    await page.getByLabel('I have read this page').check();
    await button('Agree and continue').click();
    // The fake cameras show no face: "Continue anyway".
    if (camera) await button('Continue anyway').click({ timeout: 60_000 });
    await title('Life without sunlight').waitFor();
  }

  async function answer(): Promise<void> {
    await button('I’ve finished reading').click();
    await page.getByLabel('From bacteria that use chemicals').check();
    await button('Next').click();
    await page.getByLabel('Warm springs on the sea floor').check();
    await button('Next').click();
    await page.getByRole('textbox').pressSequentially('zebra worms');
    await button('Finish').click();
  }

  it('records a whole study and uploads it, and nothing else leaves the browser', async () => {
    await open('/');
    await accessible(page);
    await page.getByRole('link', { name: 'Try the example study' }).click();
    await button('Agree and continue').waitFor();
    await accessible(page);
    await toTask();
    await accessible(page);
    await page.mouse.move(100, 300);
    await page.mouse.move(300, 350, { steps: 10 });
    await page.waitForTimeout(2500); // Past the first regular write to storage.

    const stored = await page.evaluate(storedData);
    expect(stored.indexedDB['mmstudykit/chunks']?.length).toBeGreaterThan(0);
    expect(binaryMarkers(stored)).toEqual([]);
    expect(imageFindings('storage', JSON.stringify(stored))).toEqual([]);

    await answer();
    await title('Thank you for taking part').waitFor();
    await accessible(page);
    const left = await page.evaluate(storedData);
    expect(left.indexedDB).toEqual({ 'mmstudykit/chunks': [], 'mmstudykit/sessions': [] });

    const files = received();
    const manifests = Object.keys(files).filter((p) => p.endsWith('manifest.json'));
    expect(manifests).toHaveLength(1);
    const dir = dirname(manifests[0] ?? '');
    const manifest = JSON.parse(files[manifests[0] ?? ''] ?? '{}') as {
      session: { status: string; participantId: string };
      consent: { decisions: Record<string, string> };
      streams: { name: string; stats: { count: number } }[];
    };
    expect(schemaErrors(manifest)).toBe('');
    expect(manifest.session).toMatchObject({ status: 'completed', participantId: 'demo' });
    expect(manifest.consent.decisions.face).toBe(camera ? 'granted' : 'declined');
    const count = (name: string) => manifest.streams.find((s) => s.name === name)?.stats.count ?? 0;
    expect(count('pointer.move')).toBeGreaterThan(0);
    expect(count('keyboard.keystrokes')).toBe('zebra worms'.length);
    if (camera) expect(count('face.frames')).toBeGreaterThan(0);
    const markers = files[join(dir, 'streams/task.markers.jsonl')] ?? '';
    const names = markers
      .split('\n')
      .filter(Boolean)
      .map((l) => (JSON.parse(l) as { name: string }).name);
    expect(names.filter((n) => n !== 'camera_check')).toEqual([
      'passage_shown',
      'passage_done',
      ...['question_shown', 'choice', 'answered'],
      ...['question_shown', 'choice', 'answered'],
      ...['question_shown', 'answered'],
    ]);
    for (const [path, text] of Object.entries(files)) {
      expect(path).toMatch(/^session_[^/]+\/(manifest\.json|streams\/[a-z_.]+\.(csv|jsonl))$/);
      expect(imageFindings(path, text)).toEqual([]);
      expect(text).not.toMatch(/zebra|worms/);
    }
    expect(escaped).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('continues after a reload, and deletes everything when someone leaves', async () => {
    await open('/study/?pid=leaver');
    await toTask();
    await page.reload();
    await title('Welcome back').waitFor();
    await accessible(page);
    await button('Continue').click();
    await title('Life without sunlight').waitFor({ timeout: 60_000 });
    await button('Leave study').click();
    await button('Delete my data and leave').click();
    await title('You left the study').waitFor();
    const left = await page.evaluate(storedData);
    expect(left.indexedDB['mmstudykit/chunks']).toEqual([]);
    // Only the empty marker that makes the server refuse late uploads.
    expect(Object.entries(received()).map(([path, text]) => [dirname(path), text])).toEqual([
      ['.withdrawn', ''],
    ]);
    expect(problems).toEqual([]);
  });

  it('keeps the answers while the server can’t be reached, and sends them later', async () => {
    await open('/study/?pid=offline');
    await toTask();
    online = false;
    await answer();
    await title('Your answers aren’t sent yet').waitFor({ timeout: 60_000 });
    await accessible(page);
    page.on('dialog', (d) => void d.accept());
    await page.reload(); // Even closing the page loses nothing.
    online = true;
    await title('Thank you for taking part').waitFor({ timeout: 60_000 });
    const manifests = Object.entries(received()).filter(([path]) => path.endsWith('manifest.json'));
    expect(manifests.map(([, text]) => text.includes('"participantId": "offline"'))).toEqual([
      true,
    ]);
  });
});
