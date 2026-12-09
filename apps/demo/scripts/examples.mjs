// Makes the example recordings in examples/data: a script takes part in this study, in a real
// browser, the way a person might. One person alone, then two people at the same time, as a group.
// Each zip is what the participant downloads on the last page.
//
//   pnpm build:packages && pnpm --filter @mmstudykit/demo examples
//
// The script doesn't allow the camera: a test camera shows no face, which isn't worth recording.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createReceiver } from '@mmstudykit/receiver';
import express from 'express';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const examples = join(root, '../../examples/data');
const build = '.examples';

// With an upload server, so that the group's members can compare their clocks with it.
execFileSync('pnpm', ['run', 'build'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, NODE_ENV: 'production', OUT_DIR: build, NEXT_PUBLIC_UPLOAD_URL: '/api' },
});
const dataDir = mkdtempSync(join(tmpdir(), 'mmsk-examples-'));
const app = express();
app.use('/api', createReceiver({ dataDir }));
app.use(express.static(join(root, build)));
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();

/** The same pacing every time the script runs. */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One participant, from the consent page to the download.
 * @param {object} who
 * @param {string} who.id Participant ID.
 * @param {string} [who.group] Group ID.
 * @param {number} who.seed
 * @param {number} who.pace 1 is an ordinary reader, more is slower.
 * @param {{interested: number, confused: number, bored: number} | null} who.felt Null skips it.
 * @param {string} who.wrong The first answer to the first question, changed after a moment.
 * @param {string} who.wrote The answer to the last question, typed with one mistake.
 * @param {string} file Where the zip goes, in examples/data.
 */
async function participant(who, file) {
  const r = random(who.seed);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const wait = (ms) => page.waitForTimeout(ms * who.pace * (0.75 + 0.5 * r()));
  const button = (name) => page.getByRole('button', { name, exact: true });

  /** Moves to the element the way a hand does, not in one jump, then clicks or ticks it. */
  async function click(target, how = 'click') {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    const x = box.x + box.width * (0.3 + 0.4 * r());
    const y = box.y + box.height * (0.35 + 0.3 * r());
    await page.mouse.move(x + 60 * (r() - 0.5), y - 30 - 40 * r(), { steps: 12 });
    await page.mouse.move(x, y, { steps: 8 });
    await wait(250);
    await (how === 'check' ? target.check() : target.click());
  }

  const group = who.group ? `&group=${who.group}` : '';
  await page.goto(`${origin}/study/?pid=${who.id}${group}`);
  for (const name of ['Page activity', 'Mouse, touch and pen', 'Keyboard timing'])
    await click(page.getByLabel(name), 'check');
  await click(page.getByLabel('I have read this page'), 'check');
  await wait(800);
  await click(button('Agree and continue'));
  await page.getByRole('heading', { name: 'Life without sunlight' }).waitFor();
  await wait(1500);

  // Reading: the pointer drifts along the line being read, as many people's does.
  const paragraphs = page.locator('article p');
  for (let i = 0; i < (await paragraphs.count()); i++) {
    let box = await paragraphs.nth(i).boundingBox();
    if (box.y > 350) {
      await page.mouse.wheel(0, box.y - 200);
      await wait(600);
      box = await paragraphs.nth(i).boundingBox();
    }
    const lines = Math.max(1, Math.round(box.height / 30));
    for (let line = 0; line < lines; line++) {
      const y = box.y + (line + 0.5) * (box.height / lines) + 8 * (r() - 0.5);
      await page.mouse.move(box.x + box.width * 0.15 * r(), y, { steps: 6 });
      await page.mouse.move(box.x + box.width * (0.6 + 0.35 * r()), y + 6 * r(), {
        steps: 25,
      });
      await wait(1800);
    }
    await wait(1000);
  }
  await click(button('I’ve finished reading'));

  // How it felt.
  await page.getByRole('dialog', { name: 'How did reading that feel?' }).waitFor();
  await wait(1500);
  if (who.felt) {
    for (const [item, value] of Object.entries(who.felt)) {
      const label = item[0].toUpperCase() + item.slice(1);
      const choice = page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: `${value}` });
      await click(choice, 'check');
      await wait(900);
    }
    await click(button('Done'));
  } else await click(button('Skip'));

  // The questions. The first answer to the first one is changed after a moment.
  await page.getByRole('heading', { name: /Where do the animals/ }).waitFor();
  await wait(2500);
  await click(page.getByLabel(who.wrong), 'check');
  await wait(2200);
  await click(page.getByLabel('From bacteria that use chemicals in the water'), 'check');
  await wait(900);
  await click(button('Next'));
  await page.getByRole('heading', { name: /What were the researchers/ }).waitFor();
  await wait(2000);
  await click(page.getByLabel('Warm springs on the sea floor'), 'check');
  await wait(700);
  await click(button('Next'));
  await page.getByRole('heading', { name: /What surprised you/ }).waitFor();
  await wait(2500);
  await click(page.getByRole('textbox'));
  const typo = Math.floor(who.wrote.length / 2);
  for (const [i, character] of [...who.wrote].entries()) {
    if (i === typo) {
      await page.keyboard.type('x', { delay: 0 });
      await wait(350);
      await page.keyboard.press('Backspace');
    }
    await page.keyboard.type(character);
    await wait(character === ' ' ? 260 : 140);
  }
  await wait(1200);
  await click(button('Finish'));

  await page.getByRole('heading', { name: 'Thank you for taking part' }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download the data' }).click(),
  ]);
  mkdirSync(dirname(join(examples, file)), { recursive: true });
  await download.saveAs(join(examples, file));
  await context.close();
  console.log(`${file}: ${who.id}`);
}

try {
  await participant(
    {
      id: 'P01',
      seed: 1,
      pace: 1,
      felt: { interested: 4, confused: 2, bored: 1 },
      wrong: 'From plants that sink down from the surface',
      wrote: 'That tube worms have no mouth and no gut',
    },
    'reading.zip',
  );
  // Two people at the same time, each on their own device. The second starts a little later.
  await Promise.all([
    participant(
      {
        id: 'P02',
        group: 'pair-1',
        seed: 2,
        pace: 0.8,
        felt: { interested: 5, confused: 1, bored: 1 },
        wrong: 'From sunlight that reaches the sea floor',
        wrote: 'Bacteria living inside the worms',
      },
      'pair-1/P02.zip',
    ),
    new Promise((resolve) => setTimeout(resolve, 4000)).then(() =>
      participant(
        {
          id: 'P03',
          group: 'pair-1',
          seed: 3,
          pace: 1.25,
          felt: null,
          wrong: 'From plants that sink down from the surface',
          wrote: 'How deep the springs are',
        },
        'pair-1/P03.zip',
      ),
    ),
  ]);
} finally {
  await browser.close();
  server.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(join(root, build), { recursive: true, force: true });
}
