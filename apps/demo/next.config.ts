import type { NextConfig } from 'next';

/** A site that isn't at the root of its address, e.g. `/multimodal-study-kit/demo` on GitHub Pages. */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
if (basePath && !/^(\/[\w.-]+)+$/.test(basePath))
  throw new Error(`NEXT_PUBLIC_BASE_PATH must look like /path/to/site, not "${basePath}"`);

const config: NextConfig = {
  // Plain files: a study can be hosted on any web server, without Node.
  output: 'export',
  ...(basePath && { basePath }),
  // The end-to-end test builds its own copy, with uploads on.
  ...(process.env.OUT_DIR ? { distDir: process.env.OUT_DIR } : {}),
  // /study/ → study/index.html, which every static host understands.
  trailingSlash: true,
  reactStrictMode: true,
  // `next dev` runs next to the repo's own typecheck and lint.
  devIndicators: false,
  // Don't write an AGENTS.md into the repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
