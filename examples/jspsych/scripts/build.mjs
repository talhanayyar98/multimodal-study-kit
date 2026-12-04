// Puts the study and the files it loads into dist/. That folder is the whole study: upload it to
// any web server.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const jspsych = dirname(dirname(require.resolve('jspsych')));
const keyboard = dirname(require.resolve('@jspsych/plugin-html-keyboard-response'));

const files = {
  'index.html': join(root, 'index.html'),
  'lib/jspsych.js': join(jspsych, 'dist/index.browser.min.js'),
  'lib/jspsych.css': join(jspsych, 'css/jspsych.css'),
  'lib/plugin-html-keyboard-response.js': join(keyboard, 'index.browser.min.js'),
  'lib/mmstudykit.js': require.resolve('@mmstudykit/jspsych/mmstudykit.js'),
  'lib/mmstudykit.css': require.resolve('@mmstudykit/jspsych/styles.css'),
};

mkdirSync(join(root, 'dist/lib'), { recursive: true });
for (const [name, from] of Object.entries(files)) copyFileSync(from, join(root, 'dist', name));
