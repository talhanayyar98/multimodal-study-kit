/** Run the receiver on its own: `DATA_DIR=./data TOKEN=… ORIGINS=https://study.example pnpm start` */
import express from 'express';

import { createReceiver } from './app.js';

const { DATA_DIR = './data', TOKEN, ORIGINS = '', PORT = '8787', HOST = '127.0.0.1' } = process.env;
const origins = parseOrigins(ORIGINS);

const app = express();
app.disable('x-powered-by');
app.use(createReceiver({ dataDir: DATA_DIR, origins, ...(TOKEN ? { token: TOKEN } : {}) }));
app.listen(Number(PORT), HOST, (error) => {
  if (error) throw error;
  console.log(`Receiving sessions on http://${HOST}:${PORT}, saving to ${DATA_DIR}`);
  if (!TOKEN) console.log('No TOKEN set: anyone who can reach this address can upload.');
  console.log(
    origins.length
      ? `Uploads allowed from: ${origins.join(', ')}`
      : 'No ORIGINS set: only pages served from this same address can upload.',
  );
});

/** A comma-separated list of origins, without trailing slashes. */
function parseOrigins(list: string): string[] {
  return list
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
}
