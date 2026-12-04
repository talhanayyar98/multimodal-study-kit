import type { NextConfig } from 'next';

const config: NextConfig = {
  // Plain files: a study can be hosted on any web server, without Node.
  output: 'export',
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
