import { createHash, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import express from 'express';
import type { ErrorRequestHandler, RequestHandler, Router } from 'express';

import { RequestError } from './parse.js';
import { SessionStore } from './store.js';

const DEFAULT_MAX_SESSION_BYTES = 500_000_000;

export interface ReceiverOptions {
  /** Where sessions are stored. */
  dataDir: string;
  /** Require `Authorization: Bearer <token>`. Participants can see it: it only keeps strangers out. */
  token?: string;
  /** Origins that may upload from a browser, e.g. `https://study.example`. Same-origin always works. */
  origins?: readonly string[];
  /** Largest size of one session. Default 500 MB. */
  maxSessionBytes?: number;
}

/**
 * The upload protocol as an Express router. Mount it in your own app
 * (`app.use('/study-data', createReceiver({ dataDir }))`) or run `pnpm start`.
 */
export function createReceiver(options: ReceiverOptions): Router {
  const store = new SessionStore(
    resolve(options.dataDir),
    options.maxSessionBytes ?? DEFAULT_MAX_SESSION_BYTES,
  );
  const router = express.Router();
  router.use(cors(options.origins ?? []));
  if (options.token) router.use(requireToken(options.token));

  router.post('/sessions/:id/parts', express.json({ limit: '5mb' }), async (req, res) => {
    await store.addParts(req.params.id, req.body);
    res.sendStatus(204);
  });
  router.put('/sessions/:id/manifest', express.json({ limit: '20mb' }), async (req, res) => {
    const missing = await store.putManifest(req.params.id, req.body);
    if (missing.length) res.status(409).json({ missing });
    else res.sendStatus(204);
  });
  router.delete('/sessions/:id', async (req, res) => {
    await store.withdraw(req.params.id);
    res.sendStatus(204);
  });
  router.get('/time', (_req, res) => {
    // Monotonic while the server runs, and in Unix ms, so members of a group line up by it.
    const t = Math.round((performance.timeOrigin + performance.now()) * 1000) / 1000;
    res.set('cache-control', 'no-store').json({ t });
  });
  router.use(onError);
  return router;
}

function cors(origins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (origin && origins.includes(origin)) {
      res.vary('origin');
      res.set('access-control-allow-origin', origin);
      if (req.method === 'OPTIONS') {
        res.set('access-control-allow-methods', 'GET, POST, PUT, DELETE');
        res.set('access-control-allow-headers', 'authorization, content-type');
        res.set('access-control-max-age', '7200');
      }
    }
    if (req.method === 'OPTIONS') res.sendStatus(204);
    else next();
  };
}

function requireToken(token: string): RequestHandler {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  const expected = hash(`Bearer ${token}`);
  return (req, res, next) => {
    if (timingSafeEqual(hash(req.get('authorization') ?? ''), expected)) next();
    else res.status(401).json({ error: 'missing or wrong token' });
  };
}

const onError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  // body-parser errors (bad JSON, too large) carry a status too.
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number' && status < 500) {
    const message = error instanceof RequestError ? error.message : 'the request was refused';
    res.status(status).json({ error: message });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'the server could not save the data' });
};
