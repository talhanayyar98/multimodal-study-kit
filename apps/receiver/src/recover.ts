/**
 * Publish sessions whose participant never finished: `DATA_DIR=./data pnpm recover [minutes]`.
 * Takes sessions that received nothing for that long (default 120 minutes).
 */
import { resolve } from 'node:path';

import { SessionStore } from './store.js';

const DEFAULT_IDLE_MINUTES = 120;

const minutes = Number(process.argv[2] ?? DEFAULT_IDLE_MINUTES);
if (!Number.isFinite(minutes) || minutes < 0) throw new Error('usage: recover [idle minutes]');
const dataDir = resolve(process.env.DATA_DIR ?? './data');
const ids = await new SessionStore(dataDir, Infinity).recover(minutes * 60_000);
for (const id of ids) console.log(`session_${id}`);
console.log(`${ids.length} unfinished session(s) saved to ${dataDir}`);
