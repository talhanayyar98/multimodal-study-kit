// Builds dist/mmstudykit.js and dist/mmstudykit.css: everything a study needs, as one script tag
// and one stylesheet. Plain HTML studies have no bundler.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const { metafile } = await build({
  entryPoints: [join(root, 'src/bundle.ts')],
  metafile: true,
  outfile: join(root, 'dist/mmstudykit.js'),
  bundle: true,
  format: 'iife',
  globalName: 'mmsk',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  legalComments: 'eof',
  logLevel: 'warning',
  banner: {
    js: `/* multimodal-study-kit ${version} (Apache-2.0). Includes other software: see mmstudykit.LICENSES.txt. */`,
  },
});

const participantScreens = readFileSync(require.resolve('@mmstudykit/react/styles.css'), 'utf8');
writeFileSync(
  join(root, 'dist/mmstudykit.css'),
  participantScreens + readFileSync(join(root, 'src/styles.css'), 'utf8'),
);

// The licences of everything that ended up in the script file, which they ask to be kept with it.
const packages = new Set();
for (const file of Object.keys(metafile.inputs)) {
  const found = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(file);
  if (found && !found[2].startsWith('@mmstudykit/')) packages.add(found[1]);
}
const licences = [...packages].sort().map((folder) => {
  const { name, version: v } = JSON.parse(readFileSync(resolve(folder, 'package.json'), 'utf8'));
  const file = readdirSync(resolve(folder)).find((f) => /^licen[cs]e/i.test(f));
  if (!file) throw new Error(`${name} has no licence file`);
  return `${name} ${v}\n\n${readFileSync(resolve(folder, file), 'utf8').trim()}`;
});
writeFileSync(
  join(root, 'dist/mmstudykit.LICENSES.txt'),
  `mmstudykit.js includes these packages:\n\n${licences.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`,
);
