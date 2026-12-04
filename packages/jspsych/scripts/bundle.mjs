// Builds dist/mmstudykit.js and dist/mmstudykit.css: everything a study needs, as one script tag
// and one stylesheet. Plain HTML studies have no bundler.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

await build({
  entryPoints: [join(root, 'src/bundle.ts')],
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
    js: `/* multimodal-study-kit ${version} (Apache-2.0). Includes React and fflate (MIT). */`,
  },
});

const participantScreens = readFileSync(require.resolve('@mmstudykit/react/styles.css'), 'utf8');
writeFileSync(
  join(root, 'dist/mmstudykit.css'),
  participantScreens + readFileSync(join(root, 'src/styles.css'), 'utf8'),
);
