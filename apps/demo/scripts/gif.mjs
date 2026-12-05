// Makes docs/public/demo.gif, the picture in the README: `pnpm --filter @mmstudykit/demo gif`.
// Someone takes part in the example study, then looks at the recording as a researcher.
/* global navigator, addEventListener, OffscreenCanvas, createImageBitmap */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'out');
const clip = join(root, '../../packages/face/e2e/fixtures/face.mjpeg');
/** Without a face to film, the participant doesn't allow the camera. */
const camera = existsSync(clip);

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  // With another type, Next.js loads the whole next page, and the recording in memory is gone.
  '.txt': 'text/plain',
};
const server = createServer((req, res) => {
  const path = join(out, new URL(req.url, 'http://x').pathname);
  const file = extname(path) ? path : join(path, 'index.html');
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const browser = await chromium.launch({
  args: camera
    ? [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-video-capture=${clip}`,
      ]
    : [],
});
const viewport = { width: 880, height: 560 };
const page = await browser.newPage({ viewport });
const frames = [];
/** Shows what's on the page now for this long. */
const show = async (ms) => {
  frames.push({ png: (await page.screenshot()).toString('base64'), ms });
};
const button = (name) => page.getByRole('button', { name, exact: true });
const title = (name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
/** Moves the mouse like a person, and shows it when it's there. */
const point = async (locator, ms = 350) => {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + Math.min(box.width, 90) / 2, box.y + box.height / 2, { steps: 12 });
  await show(ms);
};
// The pointer isn't part of screenshots, and the researcher view names the browser.
await page.addInitScript(() => {
  Object.defineProperties(navigator, {
    userAgent: { value: navigator.userAgent.replace('Headless', '') },
    userAgentData: { value: undefined },
  });
  addEventListener('DOMContentLoaded', () => {
    const arrow = document.createElement('div');
    arrow.style.cssText =
      'position:fixed;top:0;left:0;z-index:99999;pointer-events:none;width:14px;height:22px;background:#111;outline:1px solid #fff;clip-path:polygon(0 0,0 75%,28% 60%,48% 100%,66% 92%,46% 54%,100% 54%)';
    addEventListener(
      'pointermove',
      (e) => {
        arrow.style.translate = `${e.clientX}px ${e.clientY}px`;
        document.body.append(arrow);
      },
      true,
    );
  });
});

await page.goto(`http://127.0.0.1:${server.address().port}/study/?pid=P017`);
await button('Agree and continue').waitFor();
await show(1200);
const allow = camera
  ? ['Allow everything below']
  : ['Page activity', 'Mouse, touch and pen', 'Keyboard timing'];
for (const name of [...allow, 'I have read this page']) {
  await page.getByLabel(name).check();
  await point(page.getByLabel(name));
}
await button('Agree and continue').click();
if (camera) {
  await button('Continue').waitFor({ timeout: 60_000 });
  await show(1500);
  await button('Continue').click();
}

await title('Life without sunlight');
await show(1200);
// Reading: a few lines, the mouse following, then scrolling on.
for (const [x, y, scroll] of [
  [260, 260, 0],
  [480, 300, 140],
  [300, 330, 0],
  [520, 280, 160],
  [340, 350, 0],
  [460, 300, 200],
]) {
  await page.mouse.move(x, y, { steps: 25 });
  await page.waitForTimeout(700);
  await page.mouse.wheel(0, scroll);
  await page.waitForTimeout(500);
  await show(220);
}
await point(button('I’ve finished reading'));
await button('I’ve finished reading').click();
await page.waitForTimeout(1500);
for (const answer of ['From bacteria that use chemicals', 'Warm springs on the sea floor']) {
  await point(page.getByLabel(answer), 250);
  await page.waitForTimeout(900);
  await page.getByLabel(answer).check();
  await show(500);
  await button('Next').click();
  await page.waitForTimeout(900);
}
for (const part of ['Giant ', 'tube worms ', 'without mouths!']) {
  await page.getByRole('textbox').pressSequentially(part, { delay: 130 });
  await show(350);
}
await button('Finish').click();
await title('Thank you for taking part');
await show(1800);

await page.getByRole('link', { name: 'See it as a researcher' }).click();
await page.getByText('Timeline').first().waitFor();
await page.waitForTimeout(1000);
await show(1800);
await page.getByRole('heading', { name: 'Timeline' }).evaluate((h) => {
  h.scrollIntoView();
});
await page.waitForTimeout(500);
await show(3500);

const gifenc = readFileSync(
  createRequire(import.meta.url).resolve('gifenc/dist/gifenc.esm.js'),
  'base64',
);
const tab = await browser.newPage();
const gif = await tab.evaluate(
  async ({ frames, gifenc, viewport }) => {
    const { GIFEncoder, quantize, applyPalette } = await import(
      `data:text/javascript;base64,${gifenc}`
    );
    const canvas = new OffscreenCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const encoder = GIFEncoder();
    for (const { png, ms } of frames) {
      const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
      ctx.drawImage(await createImageBitmap(blob), 0, 0);
      const { data } = ctx.getImageData(0, 0, viewport.width, viewport.height);
      const palette = quantize(data, 128);
      encoder.writeFrame(applyPalette(data, palette), viewport.width, viewport.height, {
        palette,
        delay: ms,
      });
    }
    encoder.finish();
    let text = '';
    for (const byte of encoder.bytes()) text += String.fromCharCode(byte);
    return btoa(text);
  },
  { frames, gifenc, viewport },
);
mkdirSync(join(root, '../../docs/public'), { recursive: true });
writeFileSync(join(root, '../../docs/public/demo.gif'), Buffer.from(gif, 'base64'));
console.log(
  `docs/public/demo.gif: ${frames.length} pictures, ${Math.round((gif.length * 3) / 4096)} KB`,
);
await browser.close();
server.close();
