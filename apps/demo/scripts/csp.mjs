// Adds a strict Content-Security-Policy to every exported page, so it applies on any host.
// The browser then refuses to contact anything except this site and the upload server, whatever
// the code does. Next.js puts small inline scripts into each page: they're allowed by their hash.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, process.env.OUT_DIR ?? 'out');
const upload = process.env.NEXT_PUBLIC_UPLOAD_URL;
const uploadOrigin = upload?.startsWith('http') ? ` ${new URL(upload).origin}` : '';

for (const name of readdirSync(out, { recursive: true })) {
  if (!String(name).endsWith('.html')) continue;
  const file = join(out, String(name));
  const html = readFileSync(file, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  const hashes = inline.map(
    ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
  );
  const policy = [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${[...new Set(hashes)].join(' ')}`,
    "worker-src 'self'",
    `connect-src 'self'${uploadOrigin}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "style-src 'self'",
    "media-src 'self' blob: mediastream:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}"/>`;
  // First in <head>: a policy only covers what comes after it.
  writeFileSync(file, html.replace(/<head>/, `<head>${meta}`));
}
