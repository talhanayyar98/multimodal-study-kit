// Timing and performance in Chromium, Firefox and WebKit: `pnpm --filter @mmstudykit/benchmarks bench`.
// Takes about 5 minutes, and needs `pnpm build:packages` first. Writes results.json and the tables
// in docs/benchmarks.md. Close other programs, and don't touch the mouse while it runs.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { arch, cpus, release, totalmem, type as osType } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const face = join(here, '../packages/face');
const assets = join(face, '.test-assets');
const quick = process.argv.includes('--quick');

execFileSync('node', ['scripts/prepare-test-assets.mjs'], { cwd: face, stdio: 'inherit' });
const bundle = await build({
  entryPoints: [join(here, 'page.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  write: false,
  logLevel: 'warning',
});
const page = `<!doctype html><meta charset="utf-8"><title>benchmarks</title><body style="height:100vh"><script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`;

const types = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  // Two copies of the page: browsers give more precise timers to cross-origin isolated ones.
  const isolated = {
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
  };
  const headers = pathname.startsWith('/isolated') ? isolated : {};
  if (!extname(pathname))
    return res.writeHead(200, { 'content-type': 'text/html', ...headers }).end(page);
  try {
    const body = readFileSync(join(assets, normalize(pathname).replace(/^(\.\.[/\\])+/, '')));
    res
      .writeHead(200, { 'content-type': types[extname(pathname)] ?? 'application/octet-stream' })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const results = [];
for (const [name, type] of [
  ['Chromium', chromium],
  ['Firefox', firefox],
  ['WebKit', webkit],
]) {
  const browser = await type.launch();
  const tab = await browser.newPage();
  const run = (what, arg) => tab.evaluate(([w, a]) => window.bench[w](a), [what, arg]);
  const result = { browser: name, version: browser.version() };
  await tab.goto(`${origin}/isolated`);
  result.timerIsolated = (await run('isolated')) ? await run('timer') : null;
  result.mark = await run('mark'); // It takes less than the coarser clock can tell.
  await tab.goto(origin);
  result.timer = await run('timer');
  result.events = await run('events');
  const busy = run('busy');
  for (let i = 0; i < 60; i++) {
    await tab.mouse.move(100 + i * 5, 200);
    await new Promise((resolve) => setTimeout(resolve, 37));
  }
  result.busy = await busy;
  result.alignment = await run('alignment');
  result.face = await run('face', quick ? 5 : 30);
  result.load = await run('load', quick ? 1 : 5);
  console.log(JSON.stringify(result, null, 2));
  results.push(result);
  await browser.close();
}
server.close();

const machine = `${cpus()[0].model}, ${Math.round(totalmem() / 2 ** 30)} GB memory, ${osType() === 'Darwin' ? `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}` : `${osType()} ${release()}`} (${arch()})`;
const date = new Date().toLocaleDateString('sv'); // Local, like 2026-12-31.
if (!quick) {
  writeFileSync(
    join(here, 'results.json'),
    JSON.stringify({ date, machine, results }, null, 2) + '\n',
  );
  await import('./tables.mjs');
}
