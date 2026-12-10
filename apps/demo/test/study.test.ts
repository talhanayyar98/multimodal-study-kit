/**
 * The whole demo, end to end: the exported site under its strict Content-Security-Policy, the
 * participant's way through it, uploads to the real receiver, and the researcher view. The site is
 * served from a path below the root, as on GitHub Pages, so nothing may assume it's at the root.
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
const fixtures = join(root, '../../spec/fixtures');
const dataDir = mkdtempSync(join(tmpdir(), 'mmsk-demo-'));
/** Where the site is served from. */
const base = '/kit/demo';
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
      NEXT_PUBLIC_BASE_PATH: base,
    },
  });
  const app = express();
  app.use('/api', (_req, res, next) => {
    if (online) next();
    else res.destroy();
  });
  app.use('/api', createReceiver({ dataDir }));
  app.use(base, express.static(join(root, '.e2e')));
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
    await page.goto(origin + base + path);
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

  /** How reading felt: the probe that comes after the text. */
  const feeling = (item: string, value: string) =>
    page.getByRole('group', { name: item }).getByRole('radio', { name: value, exact: true });

  async function answer(check = false): Promise<void> {
    await button('I’ve finished reading').click();
    await page.getByRole('dialog', { name: 'How did reading that feel?' }).waitFor();
    if (check) await accessible(page);
    await feeling('Interested', '4').check();
    await feeling('Confused', '2').check();
    await button('Done').click();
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

    await answer(true);
    await title('Thank you for taking part').waitFor();
    await accessible(page);
    expect(
      await page.getByRole('link', { name: 'open the notebook in Colab' }).getAttribute('href'),
    ).toBe(
      'https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb',
    );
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
    const rows = markers
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { name: string; data: unknown });
    const names = rows.map((m) => m.name);
    expect(names.filter((n) => n !== 'camera_check')).toEqual([
      'passage_shown',
      'passage_done',
      'probe',
      ...['question_shown', 'choice', 'answered'],
      ...['question_shown', 'choice', 'answered'],
      ...['question_shown', 'answered'],
    ]);
    expect(rows.find((m) => m.name === 'probe')?.data).toMatchObject({
      probe: 'feelings',
      trigger: 'ask',
      reason: 'passage_done',
      outcome: 'answered',
      paused: false,
      interested: 4,
      confused: 2,
      bored: null,
    });
    for (const [path, text] of Object.entries(files)) {
      expect(path).toMatch(/^session_[^/]+\/(manifest\.json|streams\/[a-z_.]+\.(csv|jsonl))$/);
      expect(imageFindings(path, text)).toEqual([]);
      expect(text).not.toMatch(/zebra|worms/);
    }

    await page.getByRole('link', { name: 'See it as a researcher' }).click();
    await title('demo').waitFor();
    await page
      .getByText(camera ? 'No face found: once' : 'Not allowed by the participant: camera')
      .waitFor();
    await expect.poll(() => page.locator('td', { hasText: 'question_shown' }).count()).toBe(3);
    await accessible(page);
    expect(escaped).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('runs in Finnish, from consent to the last page', async () => {
    await open('/study/?pid=suomi&lang=fi');
    await button('Hyväksy ja jatka').waitFor();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('fi');
    await page.getByLabel('Näppäinten ajoitus').waitFor();
    await accessible(page);
    if (camera) await page.getByLabel('Salli kaikki alla olevat').check();
    else
      for (const name of ['Sivun käyttö', 'Hiiri, kosketus ja kynä', 'Näppäinten ajoitus'])
        await page.getByLabel(name).check();
    await page.getByLabel('Olen lukenut tämän sivun').check();
    await button('Hyväksy ja jatka').click();
    if (camera) await button('Jatka silti').click({ timeout: 60_000 });
    await title('Elämää ilman auringonvaloa').waitFor();
    await button('Olen lukenut tekstin').click();
    await page.getByRole('dialog', { name: 'Miltä lukeminen tuntui?' }).waitFor();
    await accessible(page);
    await button('Ohita').click();
    await page.getByLabel('Bakteereista, jotka käyttävät').check();
    await button('Seuraava').click();
    await page.getByLabel('Lämpimiä lähteitä merenpohjasta').check();
    await button('Seuraava').click();
    await button('Valmis').click();
    await title('Kiitos osallistumisestasi').waitFor();
    await accessible(page);
    const manifest = Object.entries(received()).find(([path]) => path.endsWith('manifest.json'));
    expect(manifest?.[1]).toContain('"textVersion": "demo-2-fi"');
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

  it('opens a folder of recordings, and nothing leaves the browser', async () => {
    await open('/view/');
    await accessible(page);
    await page.locator('input[webkitdirectory]').setInputFiles(fixtures);
    await title('P001').waitFor();
    await page.getByText('Not allowed by the participant: camera').waitFor();
    await accessible(page);

    // From a row of the data to that moment.
    const now = page.locator('figcaption');
    await page.getByRole('button', { name: 'Show 4210.9 on the timeline' }).click();
    await expect.poll(() => now.textContent()).toBe('0:04.2 after response');
    // Zoom in on a part by dragging, and scroll on from there.
    const plot = page.locator('.plot').last();
    const drag = async (from: number, to: number) => {
      const box = await plot.boundingBox();
      if (!box) throw new Error('no timeline');
      await page.mouse.move(box.x + from * box.width, box.y + 9);
      await page.mouse.down();
      await page.mouse.move(box.x + to * box.width, box.y + 9, { steps: 3 });
      await page.mouse.up();
    };
    const ticks = () => page.locator('.ticks span').allTextContents();
    expect(await ticks()).toEqual(['0:00', '0:01', '0:02', '0:03', '0:04', '0:05']);
    await drag(0.19, 0.41);
    await expect
      .poll(ticks)
      .toEqual(['0:01.000', '0:01.200', '0:01.400', '0:01.600', '0:01.800', '0:02.000']);
    await page.locator('.scroller').evaluate((el) => {
      el.scrollLeft += el.clientWidth;
    });
    await expect.poll(async () => (await ticks())[0]).toBe('0:02.200');
    await page.setViewportSize({ width: 500, height: 800 });
    await expect.poll(async () => (await ticks())[0]).toBe('0:02.200');
    // The same without a mouse.
    await page.getByRole('button', { name: 'Show everything' }).press('Enter');
    await page.getByLabel('Moment').press('Home');
    await expect.poll(() => now.textContent()).toBe('0:00.0 ');
    await accessible(page);

    // More measures.
    await page.getByLabel('More measures').selectOption('pointer.move:y');
    await button('Add to timeline').click();
    await button('Remove pointer.move y').click();
    await expect.poll(() => button('Remove pointer.move y').count()).toBe(0);

    await page.getByRole('combobox', { name: 'Recording' }).selectOption({ index: 1 });
    await title('P002').waitFor();
    await page.getByText('their data was deleted').waitFor();

    // The message is visible wherever they are on the page, and what was open stays open.
    const photo = { name: 'photo.zip', mimeType: 'application/zip', buffer: Buffer.from('no') };
    await page.locator('input[accept]').setInputFiles(photo);
    const message = page.getByText('photo.zip is damaged');
    await message.waitFor();
    await page.locator('.viewer').evaluate((el) => {
      el.style.paddingBottom = '2000px'; // Like a recording with a long page.
      scrollTo(0, 0);
    });
    const box = await message.boundingBox();
    expect(box && box.y + box.height).toBeLessThanOrEqual(800);
    await title('P002').waitFor();
    await accessible(page);
    // The next recording replaces the message.
    await page.locator('input[webkitdirectory]').setInputFiles(fixtures);
    await title('P001').waitFor();
    await expect.poll(() => message.count()).toBe(0);

    // Playwright can only drop real files in Chromium.
    if (type === chromium) {
      const cdp = await page.context().newCDPSession(page);
      const data = { items: [], files: [join(fixtures, 'withdrawn')], dragOperationsMask: 1 };
      for (const event of ['dragEnter', 'dragOver', 'drop'] as const)
        await cdp.send('Input.dispatchDragEvent', { type: event, x: 5, y: 5, data });
      await title('P002').waitFor();
    }
    expect(escaped).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('lines up a group whose members each take part on their own device', async () => {
    await open('/study/?pid=G1&group=pair-1&role=driver');
    await toTask();
    const first = page;
    await open('/study/?pid=G2&group=pair-1');
    await toTask();
    await answer();
    await title('Thank you for taking part').waitFor();
    page = first;
    await answer();
    await title('Thank you for taking part').waitFor();

    const manifests = Object.entries(received())
      .filter(([path]) => path.endsWith('manifest.json'))
      .map(
        ([, text]) =>
          JSON.parse(text) as {
            group: unknown;
            clock: { reference?: { name: string } };
            streams: { name: string; stats: { count: number } }[];
          },
      );
    expect(manifests.map((m) => m.group)).toEqual(
      expect.arrayContaining([{ id: 'pair-1', role: 'driver' }, { id: 'pair-1' }]),
    );
    for (const manifest of manifests) {
      expect(schemaErrors(manifest)).toBe('');
      expect(manifest.clock.reference?.name).toBe('time-server');
      const sync = manifest.streams.find((s) => s.name === 'clock.sync');
      expect(sync?.stats.count).toBeGreaterThanOrEqual(8);
    }

    // The researcher opens the folder the server saved them in.
    await open('/view/');
    await page.locator('input[webkitdirectory]').setInputFiles(dataDir);
    await title('Group pair-1').waitFor();
    await page.getByText('G1 (driver), G2').waitFor();
    await page.getByText('Lined up by the clock of the server').waitFor();
    for (const who of ['G1', 'G2'])
      await page.getByText(`${who} · Events in the task`, { exact: true }).waitFor();
    await page.getByText('from mmstudykit import load_group').waitFor();
    await accessible(page);
    // The group comes first, then each member's own recording.
    await page.getByRole('combobox', { name: 'Recording' }).selectOption({ index: 2 });
    await title('G2').waitFor();
    expect(escaped).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('opens the example recordings that come with the site', async () => {
    await open('/');
    await page.getByRole('link', { name: 'Look at an example' }).click();
    await title('P01').waitFor();
    await page.getByText('Not allowed by the participant: camera').waitFor();
    await expect.poll(() => page.locator('td', { hasText: 'question_shown' }).count()).toBe(3);
    await page.getByText('session = load_session("reading.zip")').waitFor();
    await accessible(page);
    await page.getByRole('button', { name: 'two people at once' }).click();
    await title('Group pair-1').waitFor();
    await page.getByText('Lined up by the clock of the server').waitFor();
    await page.getByText('group = load_group("pair-1", group="pair-1")').waitFor();
    await accessible(page);
    // An address that opens the example by itself, to send to someone.
    await open('/view/?example=pair-1');
    await title('Group pair-1').waitFor();
    expect(escaped).toEqual([]);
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
