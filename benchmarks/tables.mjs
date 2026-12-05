// Writes results.json into docs/benchmarks.md. run.mjs does this at the end.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

const here = dirname(fileURLToPath(import.meta.url));
const { date, machine, results } = JSON.parse(readFileSync(join(here, 'results.json'), 'utf8'));

const round = (x, digits = 0) => (typeof x === 'number' ? x.toFixed(digits) : '–');
const usual = (s, unit, digits) =>
  `${round(s?.p50, digits)} ${unit} (95%: ${round(s?.p95, digits)})`;
const rows = [
  ['Smallest step of the clock', (r) => `${round(r.timer, 3)} ms`],
  ['… on a cross-origin isolated page', (r) => `${round(r.timerIsolated, 3)} ms`],
  ['`mark()` takes', (r) => usual(r.mark, 'µs', 1)],
  ['An event’s recorded time is off by', (r) => `${round(r.events.max, 1)} ms at most`],
  ['Busy page: handlers run late by', (r) => usual(r.busy.clock, 'ms')],
  ['Busy page: recorded time is off by', (r) => `${round(r.busy.recorded.max, 1)} ms at most`],
  ['Camera sees a change after its marker', (r) => usual(r.alignment, 'ms')],
  ['Time between pictures, at 15 per second', (r) => usual(r.face.intervalMs, 'ms')],
  ['Time per picture, without a face', (r) => usual(r.face.inferenceMs, 'ms')],
  ['Main-thread time, all sensors on', (r) => `${round(r.load.percent.p50, 1)} %`],
  ['Long frames in 5 seconds', (r) => round(r.load.longFrames)],
].map(([what, value]) => [what, ...results.map(value)]);
const head = ['', ...results.map((r) => `${r.browser} ${r.version.split('.')[0]}`)];
const tables = `_${date}, ${machine}. Browsers without a window (headless), from Playwright._

${[head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')}`;

const file = join(here, '../docs/benchmarks.md');
const page = readFileSync(file, 'utf8').replace(
  /(?<=<!-- results -->).*(?=<!-- \/results -->)/s,
  () => `\n\n${tables}\n\n`,
);
if (!page.includes(tables)) throw new Error('docs/benchmarks.md has no place for the results');
writeFileSync(file, await format(page, { ...(await resolveConfig(file)), parser: 'markdown' }));
