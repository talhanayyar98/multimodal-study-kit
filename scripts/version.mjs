// Gives every package the next version: `pnpm run version`, before a release (docs/RELEASING.md).
// Changesets updates the package.json files and changelogs. This copies the version to the places
// it doesn't know about: the code, the Python package and CITATION.cff.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('pnpm', ['exec', 'changeset', 'version'], { cwd: root, stdio: 'inherit' });
const { version } = JSON.parse(readFileSync(join(root, 'packages/core/package.json'), 'utf8'));

function replace(file, pattern, text) {
  const path = join(root, file);
  const before = readFileSync(path, 'utf8');
  if (!pattern.test(before)) throw new Error(`${file}: no version found`);
  writeFileSync(path, before.replace(pattern, text));
}
for (const name of ['core', 'sensors', 'face', 'jspsych'])
  replace(`packages/${name}/src/version.ts`, /VERSION = '[^']+'/, `VERSION = '${version}'`);
replace(
  'python/mmstudykit/src/mmstudykit/_version.py',
  /__version__ = "[^"]+"/,
  `__version__ = "${version}"`,
);
replace('CITATION.cff', /^version: .*$/m, `version: ${version}`);
const today = new Date().toLocaleDateString('sv');
replace('CITATION.cff', /^(# )?date-released: .*$/m, `date-released: ${today}`);
execFileSync('pnpm', ['install', '--lockfile-only'], { cwd: root, stdio: 'inherit' });
console.log(`\nEvery package is at ${version}.`);
