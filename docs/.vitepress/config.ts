/**
 * The site is made from the Markdown files that are also read on GitHub. Links between them stay
 * relative, so they work in both places: this file turns them into links to the site's pages, and
 * links to anything else into links to GitHub.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitepress';

/** Pages outside this folder can't find Vue by themselves. This is the one VitePress uses. */
const vue = dirname(
  createRequire(createRequire(import.meta.url).resolve('vitepress')).resolve('vue/package.json'),
);
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const repository = 'https://github.com/talhanayyar98/multimodal-study-kit';
const base = process.env.DOCS_BASE ?? '/multimodal-study-kit/';

const icon = `data:image/svg+xml,${encodeURIComponent(
  readFileSync(join(root, 'apps/demo/app/icon.svg'), 'utf8'),
)}`;

/** File in the repository → page on the site. */
const PAGES: Record<string, string> = {
  'docs/index.md': 'index.md',
  'docs/getting-started.md': 'getting-started.md',
  'docs/react.md': 'react.md',
  'docs/jspsych.md': 'jspsych.md',
  'docs/groups.md': 'groups.md',
  'docs/face.md': 'face.md',
  'docs/privacy.md': 'privacy.md',
  'docs/benchmarks.md': 'benchmarks.md',
  'docs/face-worker.md': 'face-worker.md',
  'python/mmstudykit/README.md': 'python.md',
  'apps/receiver/README.md': 'receiver.md',
  'spec/README.md': 'format.md',
  'spec/upload-protocol.md': 'upload-protocol.md',
  'CONTRIBUTING.md': 'contributing.md',
  'docs/api/@mmstudykit/core.md': 'api/core.md',
  'docs/api/@mmstudykit/sensors.md': 'api/sensors.md',
  'docs/api/@mmstudykit/face.md': 'api/face.md',
  'docs/api/@mmstudykit/react.md': 'api/react.md',
  'docs/api/@mmstudykit/jspsych.md': 'api/jspsych.md',
};

/** Where a link in a Markdown file leads on the site. Fails if the file it names doesn't exist. */
function siteLink(href: string, from: string): string {
  const [, path = '', hash = ''] = /^([^#]*)(#.*)?$/.exec(href) ?? [];
  if (!path || /^([a-z]+:|\/)/i.test(path)) return href;
  const target = relative(root, join(root, dirname(from), decodeURI(path)));
  if (!existsSync(join(root, target)))
    throw new Error(`${from} links to ${target}, which is missing`);
  const page = PAGES[target];
  if (page) return `/${page.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')}${hash}`;
  return `${repository}/blob/main/${target}${hash}`;
}

export default defineConfig({
  title: 'multimodal-study-kit',
  description:
    'Record behavior in browser-based research studies: webcam face features, pointer, keystroke timing and task events on one clock, without storing video.',
  base,
  head: [['link', { rel: 'icon', href: icon }]],
  srcDir: '..',
  outDir: 'dist',
  cleanUrls: true,
  lastUpdated: false,
  rewrites: (id) => PAGES[id] ?? id,
  // Everything that isn't a page. Their links are GitHub links.
  srcExclude: [
    '**/node_modules/**',
    'README.md',
    'PLAN.md',
    'CODE_OF_CONDUCT.md',
    'SECURITY.md',
    '.*/**',
    'packages/**',
    'examples/**',
    'apps/demo/**',
    'docs/RELEASING.md',
    'docs/api/README.md',
    'docs/dist/**',
    '**/.venv/**',
  ],
  vite: { resolve: { alias: [{ find: /^vue(?=$|\/)/, replacement: vue }] } },
  markdown: {
    config(md) {
      md.core.ruler.push('site-links', (state) => {
        const { relativePath } = state.env as { relativePath?: string };
        const file = Object.keys(PAGES).find((f) => PAGES[f] === relativePath);
        if (!file) return;
        for (const block of state.tokens)
          for (const link of block.children ?? []) {
            const href = link.attrGet('href');
            if (href) link.attrSet('href', siteLink(href, file));
          }
      });
    },
  },
  themeConfig: {
    logo: icon,
    search: { provider: 'local' },
    outline: [2, 3],
    socialLinks: [{ icon: 'github', link: repository }],
    nav: [
      { text: 'Guide', link: '/getting-started' },
      { text: 'API', link: '/api/core' },
      { text: 'Demo', link: 'https://talhanayyar98.github.io/multimodal-study-kit/demo/' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/getting-started' },
          { text: 'React', link: '/react' },
          { text: 'jsPsych', link: '/jspsych' },
          { text: 'Groups', link: '/groups' },
          { text: 'Face sensor', link: '/face' },
          { text: 'Privacy and ethics', link: '/privacy' },
        ],
      },
      {
        text: 'Data',
        items: [
          { text: 'Analyse it in Python', link: '/python' },
          { text: 'Collect it on your server', link: '/receiver' },
          { text: 'File format', link: '/format' },
          { text: 'Upload protocol', link: '/upload-protocol' },
        ],
      },
      {
        text: 'Measurements',
        items: [
          { text: 'Timing and performance', link: '/benchmarks' },
          { text: 'Where the face engine runs', link: '/face-worker' },
        ],
      },
      {
        text: 'API reference',
        items: ['core', 'sensors', 'face', 'react', 'jspsych'].map((name) => ({
          text: `@mmstudykit/${name}`,
          link: `/api/${name}`,
        })),
      },
      { text: 'Contributing', link: '/contributing' },
    ],
  },
});
