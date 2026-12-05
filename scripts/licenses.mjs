// Fails if a dependency's licence could restrict the studies that use the toolkit: `pnpm licenses:check`.
import { execFileSync } from 'node:child_process';

/** What participants' browsers or researchers' servers get. */
const PUBLISHED = ['core', 'sensors', 'face', 'react', 'jspsych'].map((n) => `@mmstudykit/${n}`);
const PERMISSIVE = /^(MIT|ISC|0BSD|Zlib|CC0-1\.0|BlueOak-1\.0\.0|Apache-2\.0|BSD-[23]-Clause)$/;
/** Tools may be LGPL or MPL: they aren't passed on. GPL and AGPL are out everywhere. */
const FORBIDDEN = /\bA?GPL|unknown|unlicensed/i;

const list = (...args) => {
  const out = execFileSync('pnpm', [...args, 'licenses', 'list', '--json'], { encoding: 'utf8' });
  if (!out.trim().startsWith('{')) return []; // "No licenses in packages found"
  return Object.entries(JSON.parse(out)).flatMap(([licence, packages]) =>
    packages.map((p) => ({ licence, name: p.name })),
  );
};

const problems = list('-r').filter((p) => FORBIDDEN.test(p.licence));
for (const name of PUBLISHED)
  for (const p of list('--filter', name, '--prod'))
    if (!PERMISSIVE.test(p.licence)) problems.push({ ...p, name: `${p.name} (in ${name})` });

for (const { name, licence } of problems) console.error(`${name}: ${licence}`);
if (problems.length) process.exit(1);
console.log('Every licence is fine.');
