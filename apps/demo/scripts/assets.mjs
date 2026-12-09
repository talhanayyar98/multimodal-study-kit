// Puts the face sensor's self-hosted files into public/. In your own project this is one line:
// npx mmstudykit-face copy-assets public/mmstudykit-face
// Also the example recordings, which the researcher view opens on request.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureModel } from '../../../packages/face/scripts/model.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, '../../packages/face/dist/cli.js');
const model = await ensureModel(); // Cached for the whole repo, so builds work offline.
execFileSync('node', [cli, 'copy-assets', 'public/mmstudykit-face', '--model', model], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});

rmSync(join(root, 'public/examples'), { recursive: true, force: true });
cpSync(join(root, '../../examples/data'), join(root, 'public/examples'), {
  recursive: true,
  filter: (path) => !path.endsWith('.md'),
});
