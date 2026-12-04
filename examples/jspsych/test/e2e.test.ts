/** Takes part in the example, from script tags to the downloaded data. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Ajv2020 } from 'ajv/dist/2020.js';
import { strFromU8, unzipSync } from 'fflate';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { preview } from 'vite';
import type { PreviewServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let server: PreviewServer;
let browser: Browser;
let url: string;

beforeAll(async () => {
  execFileSync('node', ['scripts/build.mjs'], { cwd: root });
  server = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } });
  url = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  await server.close();
});

it('records every trial, and contacts nobody', async () => {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => problems.push(m.text()));
  page.on('request', (r) => {
    if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) problems.push(r.url());
  });

  await page.goto(`${url}?pid=E2E-002`);
  await page.getByLabel('Allow everything below').check();
  await page.getByLabel('I have read this page').check();
  await page.getByRole('button', { name: 'Agree and continue' }).click();
  await page.getByText('Be as fast as you can').waitFor();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Space');

  const row = page.getByText(/^[←→]{5}$/);
  for (let i = 0; i < 16; i++) {
    const arrows = await row.innerText();
    await page.keyboard.press(arrows[2] === '←' ? 'f' : 'j');
    await row.waitFor({ state: 'detached' });
  }
  await page.getByRole('heading', { name: 'Thank you for taking part' }).waitFor();
  expect(problems).toEqual([]);

  const zip = await (await download).path();
  const files = Object.entries(unzipSync(readFileSync(zip)));
  const file = (name: string) =>
    strFromU8(files.find(([path]) => path.endsWith(name))?.[1] ?? new Uint8Array());
  const schema = readFileSync(join(root, '../../spec/manifest.schema.json'), 'utf8');
  const ajv = new Ajv2020({ strictTuples: false, validateFormats: false });
  ajv.validate(JSON.parse(schema) as object, JSON.parse(file('manifest.json')));
  expect(ajv.errors).toBeNull();

  const trials = file('task.markers.jsonl')
    .trim()
    .split('\n')
    .map((line) => (JSON.parse(line) as { data: Record<string, unknown> }).data)
    .filter((data) => data.task === 'arrows');
  expect(trials).toHaveLength(16);
  expect(trials.filter((t) => t.condition === 'different')).toHaveLength(8);
  expect(trials.every((t) => t.correct === true)).toBe(true);

  const keep = process.env.MMSK_ROUNDTRIP_DIR;
  if (keep) {
    mkdirSync(keep, { recursive: true });
    copyFileSync(zip, join(keep, 'jspsych-e2e.zip'));
  }
});
