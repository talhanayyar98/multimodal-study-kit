import type { SessionMs } from './manifest.js';
import type { StreamSpec } from './streams.js';

/** One comparison of the session clock with a reference clock. */
export interface ClockReading {
  /** Session time just before the question left. */
  sent: SessionMs;
  /** Session time just after the answer arrived. */
  received: SessionMs;
  /** What the reference clock said, in its own ms. */
  reference: number;
}

/**
 * A clock that every member of a group can read, such as the researcher's server. Each session
 * records how its own clock relates to it, and readers use that to put the sessions on one
 * timeline.
 */
export interface ReferenceClock {
  /** What kind of clock this is, for the manifest (`time-server`). */
  readonly name: string;
  /**
   * Read the reference clock once. `stamp()` returns the session time: call it right before the
   * question leaves and right after the answer arrives, so that only the exchange is timed.
   */
  read(stamp: () => SessionMs, signal: AbortSignal): Promise<ClockReading>;
}

export interface TimeServerOptions {
  /** Base URL of a server that answers `GET /time`, such as `apps/receiver`. */
  url: string;
  /** Extra request headers, as for `httpSink`. A function is called before each question. */
  headers?:
    Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Replace `fetch` (for tests). */
  fetch?: typeof globalThis.fetch;
}

/**
 * The researcher's server as the reference clock: `GET {url}/time` answers `{ "t": <ms> }`
 * (spec/upload-protocol.md). Use the same server for every member of a group.
 */
export function timeServer(options: TimeServerOptions): ReferenceClock {
  const url = `${options.url.replace(/\/+$/, '')}/time`;
  return {
    name: 'time-server',
    async read(stamp, signal) {
      // Headers first: a function may fetch a token, and that mustn't count as the exchange.
      const headers =
        typeof options.headers === 'function' ? await options.headers() : (options.headers ?? {});
      const sent = stamp();
      const res = await (options.fetch ?? globalThis.fetch)(url, {
        headers,
        cache: 'no-store',
        signal,
      });
      const received = stamp();
      if (!res.ok) throw new Error(`the time server answered ${res.status}`);
      const body = (await res.json()) as { t?: unknown };
      if (typeof body.t !== 'number' || !Number.isFinite(body.t)) {
        throw new Error('the time server answered without a time');
      }
      return { sent, received, reference: body.t };
    },
  };
}

/** The `clock.sync` stream: one row per comparison with the reference clock. */
export const CLOCK_SYNC_STREAM: StreamSpec = {
  name: 'clock.sync',
  kind: 'events',
  format: 'csv',
  nominalRateHz: null,
  timestampSource: 'performance.now (midway between question and answer)',
  columns: [
    {
      name: 'reference',
      type: 'number',
      unit: 'ms',
      description:
        'What the reference clock said. The best guess is that it said this at session time t.',
      precision: 3,
    },
    {
      name: 'rtt',
      type: 'number',
      unit: 'ms',
      description:
        'Round trip: from question to answer. The pairing of t and reference is wrong by at most half of it.',
      precision: 3,
    },
  ],
};

export interface ClockSyncOptions {
  /** Time between rounds while recording, in ms. Default 30,000. */
  intervalMs?: number;
  /** Comparisons when recording starts or comes back. Default 8. */
  startReadings?: number;
  /** Comparisons in each later round. Default 3. */
  roundReadings?: number;
}

export const DEFAULT_SYNC_INTERVAL_MS = 30_000;

/**
 * Compares the session clock with a reference clock: a burst of readings when recording starts
 * or comes back (after a pause, a hidden tab or sleep), then a few every `intervalMs`. Readings
 * run one after another, never in parallel, so they don't slow each other down. A failed reading
 * ends its round; the next round tries again.
 */
export class ClockSync {
  readonly #reference: ReferenceClock;
  readonly #stamp: () => SessionMs;
  readonly #record: (row: [SessionMs, number, number]) => void;
  readonly #fail: (error: unknown) => void;
  readonly #intervalMs: number;
  readonly #startReadings: number;
  readonly #roundReadings: number;
  #abort: AbortController | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;
  #pending = 0;
  #loop: Promise<void> | null = null;

  constructor(
    reference: ReferenceClock,
    stamp: () => SessionMs,
    record: (row: [SessionMs, number, number]) => void,
    fail: (error: unknown) => void,
    options: ClockSyncOptions = {},
  ) {
    this.#reference = reference;
    this.#stamp = stamp;
    this.#record = record;
    this.#fail = fail;
    this.#intervalMs = options.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
    this.#startReadings = options.startReadings ?? 8;
    this.#roundReadings = options.roundReadings ?? 3;
  }

  get intervalMs(): number {
    return this.#intervalMs;
  }

  get running(): boolean {
    return this.#abort !== null;
  }

  /** Start comparing: a burst now, then rounds. Does nothing if already running. */
  start(): void {
    if (this.#abort) return;
    this.#abort = new AbortController();
    this.#timer = setInterval(() => {
      this.#ask(this.#roundReadings);
    }, this.#intervalMs);
    this.#ask(this.#startReadings);
  }

  /** A burst now, because the clock may have stood still (a hidden tab, sleep). */
  again(): void {
    if (this.#abort) this.#ask(this.#startReadings);
  }

  /** Stop: no more readings, and the one in progress is cancelled and not recorded. */
  stop(): void {
    this.#abort?.abort();
    this.#abort = null;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#pending = 0;
  }

  /** For tests: resolves when the readings asked for so far are done. */
  async settled(): Promise<void> {
    while (this.#loop) await this.#loop;
  }

  #ask(readings: number): void {
    this.#pending = Math.max(this.#pending, readings);
    this.#loop ??= this.#run().finally(() => {
      this.#loop = null;
    });
  }

  async #run(): Promise<void> {
    while (this.#pending > 0 && this.#abort) {
      this.#pending--;
      const { signal } = this.#abort;
      try {
        const r = await this.#reference.read(this.#stamp, signal);
        if (signal.aborted) return;
        const rtt = r.received - r.sent;
        if (!(rtt >= 0) || !Number.isFinite(r.reference)) {
          throw new Error('the reference clock gave an impossible reading');
        }
        this.#record([r.sent + rtt / 2, r.reference, rtt]);
      } catch (error) {
        if (signal.aborted) return;
        this.#pending = 0;
        this.#fail(error);
      }
    }
  }
}
