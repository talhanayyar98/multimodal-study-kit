import type { SessionBundle, StreamPart } from './export/bundle.js';
import type { SessionProgress, Sink } from './sinks.js';

export interface HttpSinkOptions {
  /** Base URL of a server that implements spec/upload-protocol.md, e.g. `https://lab.example/api`. */
  url: string;
  /**
   * Extra request headers, e.g. `{ authorization: 'Bearer …' }`. A function is called for every
   * request, so it can return a fresh token. Anything here is visible to the participant.
   */
  headers?:
    Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /**
   * Upload while the session records (default), so a closed tab loses only the last seconds and
   * finishing is quick. `false`: send nothing before the session ends.
   */
  live?: boolean;
  /** How often to upload while recording, in ms. Default 10,000. */
  intervalMs?: number;
  /** Attempts per request when finishing or withdrawing. Default 5, with growing delays. */
  attempts?: number;
  /** Delay before the second attempt, in ms; it doubles each time. Default 500. */
  retryDelayMs?: number;
  /** Give up on a single request after this long, in ms. Default 30,000. */
  timeoutMs?: number;
  /** Replace `fetch` (for tests). */
  fetch?: typeof globalThis.fetch;
}

/** Characters per upload request. Keeps requests far below common body limits (1 MB in nginx). */
const BATCH_CHARS = 400_000;
/** Data held for live upload while the server is unreachable. Older data is re-read at the end. */
const MAX_QUEUED_CHARS = 5_000_000;
/** Browsers limit the total body size of `keepalive` requests to 64 KiB. */
const KEEPALIVE_CHARS = 30_000;
const CHECKPOINT_INTERVAL_MS = 30_000;
/** Rounds of "which parts are missing?" before giving up. One is normal, more means lost parts. */
const MAX_ROUNDS = 4;

/** An upload the server refused. `status` is the HTTP status, or null if it couldn't be reached. */
export class UploadError extends Error {
  override readonly name = 'UploadError';
  readonly status: number | null;
  constructor(message: string, status: number | null, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** Upload state of the session that's currently recording. */
interface Live {
  sessionId: string;
  queue: StreamPart[];
  queuedChars: number;
  latest: SessionProgress;
  checkpointAt: number;
  timer: ReturnType<typeof setInterval>;
  abort: AbortController;
  sending: Promise<void> | null;
  stopListening: () => void;
}

/**
 * Upload sessions to your own server (protocol: `spec/upload-protocol.md`, reference server:
 * `apps/receiver`).
 *
 * The server is the source of truth about what arrived: when the session ends it lists the parts
 * it's missing, and only those are sent. That makes reloads, dropped connections and retries safe
 * without any bookkeeping here. If delivery still fails, the data stays in the participant's
 * browser and `session.retryDelivery()` tries again.
 */
export function httpSink(options: HttpSinkOptions): Sink {
  const base = options.url.replace(/\/+$/, '');
  const attempts = options.attempts ?? 5;
  const retryDelay = options.retryDelayMs ?? 500;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const withdrawn = new Set<string>();
  let live: Live | null = null;

  const once = async (
    method: string,
    path: string,
    body: string | null,
    init: { signal?: AbortSignal; keepalive?: boolean } = {},
  ): Promise<Response> => {
    const extra = typeof options.headers === 'function' ? await options.headers() : options.headers;
    // Not AbortSignal.any/timeout: Safari 17.0-17.3 lacks `any`.
    const ctl = new AbortController();
    const abort = () => {
      ctl.abort();
    };
    const timer = setTimeout(abort, timeoutMs);
    if (init.signal?.aborted) abort();
    init.signal?.addEventListener('abort', abort, { once: true });
    try {
      return await (options.fetch ?? globalThis.fetch)(`${base}${path}`, {
        method,
        headers: { ...(body === null ? {} : { 'content-type': 'application/json' }), ...extra },
        body,
        keepalive: init.keepalive ?? false,
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
    }
  };

  /** Send with retries. Resolves for 2xx and for the statuses in `accept`. */
  const send = async (
    method: string,
    path: string,
    body: string | null,
    accept: readonly number[] = [],
  ): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      let failure: UploadError;
      let retry = true;
      try {
        const res = await once(method, path, body);
        if (res.ok || accept.includes(res.status)) return res;
        failure = new UploadError(explain(res.status), res.status);
        retry = res.status >= 500 || [408, 425, 429].includes(res.status);
      } catch (error) {
        failure = new UploadError('the server could not be reached', null, { cause: error });
      }
      if (!retry || attempt >= attempts) throw failure;
      await new Promise((resolve) => setTimeout(resolve, retryDelay * 2 ** (attempt - 1)));
    }
  };

  const sessionPath = (id: string) => `/sessions/${encodeURIComponent(id)}`;
  const partsBody = (parts: readonly StreamPart[]) => JSON.stringify({ parts });

  // --- While recording ---------------------------------------------------------------------

  const flushLive = async (l: Live, leaving: boolean): Promise<void> => {
    const path = sessionPath(l.sessionId);
    if (Date.now() - l.checkpointAt >= CHECKPOINT_INTERVAL_MS) {
      const body = JSON.stringify({
        final: false,
        manifest: l.latest.manifest(),
        files: l.latest.files,
      });
      const res = await once('PUT', `${path}/manifest`, body, { signal: l.abort.signal });
      if (!res.ok) throw new UploadError(explain(res.status), res.status);
      l.checkpointAt = Date.now();
    }
    while (l.queue.length) {
      const batch = takeBatch(l.queue, leaving ? KEEPALIVE_CHARS : BATCH_CHARS);
      const chars = batch.reduce((n, p) => n + p.text.length, 0);
      try {
        const res = await once('POST', `${path}/parts`, partsBody(batch), {
          signal: l.abort.signal,
          keepalive: leaving && chars <= KEEPALIVE_CHARS,
        });
        if (!res.ok) throw new UploadError(explain(res.status), res.status);
        l.queuedChars -= chars;
      } catch (error) {
        l.queue.unshift(...batch);
        throw error;
      }
    }
  };

  const tick = (l: Live, leaving = false): void => {
    // Live upload is best effort: a failure is retried at the next tick, and whatever never
    // arrives is listed by the server at the end.
    l.sending ??= flushLive(l, leaving)
      .catch(() => undefined)
      .finally(() => {
        l.sending = null;
      });
  };

  const startLive = (progress: SessionProgress): Live => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden' && live) tick(live, true);
    };
    const hasDocument = typeof document !== 'undefined';
    if (hasDocument) document.addEventListener('visibilitychange', onHidden);
    const l: Live = {
      sessionId: progress.sessionId,
      queue: [],
      queuedChars: 0,
      latest: progress,
      checkpointAt: 0,
      timer: setInterval(() => {
        tick(l);
      }, options.intervalMs ?? 10_000),
      abort: new AbortController(),
      sending: null,
      stopListening: () => {
        if (hasDocument) document.removeEventListener('visibilitychange', onHidden);
      },
    };
    return l;
  };

  /** Stop live upload. Aborting a request is safe: the server lists what it lacks at the end. */
  const stopLive = async (): Promise<void> => {
    const l = live;
    live = null;
    if (!l) return;
    clearInterval(l.timer);
    l.stopListening();
    l.abort.abort();
    l.queue = [];
    await l.sending;
  };

  // --- Finishing ---------------------------------------------------------------------------

  const uploadMissing = async (
    bundle: SessionBundle,
    missing: readonly { stream: string; seq: number }[],
  ): Promise<void> => {
    let batch: StreamPart[] = [];
    let chars = 0;
    const flush = async () => {
      if (batch.length)
        await send('POST', `${sessionPath(bundle.sessionId)}/parts`, partsBody(batch));
      batch = [];
      chars = 0;
    };
    for (const file of bundle.files) {
      const wanted = new Set(missing.filter((m) => m.stream === file.stream).map((m) => m.seq));
      if (!wanted.size) continue;
      for await (const part of file.read(wanted)) {
        if (chars && chars + part.text.length > BATCH_CHARS) await flush();
        batch.push(part);
        chars += part.text.length;
      }
    }
    await flush();
  };

  return {
    name: 'http',

    onProgress(progress) {
      if (options.live === false || withdrawn.has(progress.sessionId)) return;
      if (live && live.sessionId !== progress.sessionId) void stopLive();
      const first = !live;
      const l = (live ??= startLive(progress));
      l.latest = progress;
      l.queue.push(...progress.parts);
      for (const p of progress.parts) l.queuedChars += p.text.length;
      while (l.queuedChars > MAX_QUEUED_CHARS && l.queue.length)
        l.queuedChars -= l.queue.shift()?.text.length ?? 0;
      if (first) tick(l);
    },

    async onEnd(bundle) {
      await stopLive();
      const body = JSON.stringify({
        final: true,
        manifest: bundle.manifest,
        files: bundle.files.map(({ path, stream, header, parts }) => ({
          path,
          stream,
          header,
          parts,
        })),
      });
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = await send('PUT', `${sessionPath(bundle.sessionId)}/manifest`, body, [409]);
        if (res.status !== 409) return;
        await uploadMissing(bundle, parseMissing(await res.json().catch(() => null)));
      }
      throw new UploadError('the server keeps reporting missing data', 409);
    },

    async onWithdraw(notice) {
      withdrawn.add(notice.sessionId);
      await stopLive();
      // Servers answer 2xx even if they never heard of the session; 404 is equally fine.
      await send('DELETE', sessionPath(notice.sessionId), null, [404]);
    },
  };
}

/** Take parts off the front of the queue, up to `limit` characters but always at least one. */
function takeBatch(queue: StreamPart[], limit: number): StreamPart[] {
  let n = 0;
  let chars = 0;
  for (const part of queue) {
    if (n && chars + part.text.length > limit) break;
    chars += part.text.length;
    n++;
  }
  return queue.splice(0, n);
}

function parseMissing(value: unknown): { stream: string; seq: number }[] {
  const missing = (value as { missing?: unknown } | null)?.missing;
  if (!Array.isArray(missing) || !missing.length) {
    throw new UploadError(
      'the server refused the session (409) without listing missing parts',
      409,
    );
  }
  return missing as { stream: string; seq: number }[];
}

function explain(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return `the server refused the upload (${status}): check the token and the allowed origins`;
    case 404:
      return 'the upload address was not found (404): check the URL';
    case 410:
      return 'the session was withdrawn (410)';
    case 413:
      return 'the server does not accept uploads this large (413)';
    default:
      return `the server answered with an error (${status})`;
  }
}
