/**
 * Self-report probes: what they are, and when scheduled ones are due. No React here, so the
 * timing can be tested with plain numbers.
 */

/** A rating on a row of points, such as 1 to 5. Recorded as the number chosen. */
export interface ProbeScale {
  type?: 'scale';
  /** snake_case. Becomes the column name in the data. */
  id: string;
  /** The question, such as `Frustrated`. */
  label: string;
  /** How many points. Default 5, or the number of `labels`. */
  points?: number;
  /** The value of the first point. Default 1. */
  start?: number;
  /** Shown under the first point, such as `Not at all`. */
  low?: string;
  /** Shown under the last point, such as `Very much`. */
  high?: string;
  /** A label for every point, instead of `low` and `high`. */
  labels?: readonly string[];
}

/** One answer from a list. Recorded as the chosen option's `value`. */
export interface ProbeChoice {
  type: 'choice';
  /** snake_case. Becomes the column name in the data. */
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
}

export type ProbeItem = ProbeScale | ProbeChoice;

/** When to ask a probe by itself, counted in time spent on the task. */
export interface ProbeSchedule {
  /** Milliseconds of task time between probes. Pauses and time spent answering don't count. */
  every: number;
  /** Vary each interval by up to this many milliseconds either way, so probes can't be anticipated. Default 0. */
  jitter?: number;
  /** Task time before the first probe. Default: one interval. */
  first?: number;
  /**
   * Wait until the participant hasn't typed or clicked for this many milliseconds, so a probe
   * doesn't interrupt a word or a click. Default 2000. 0 asks straight away.
   */
  quiet?: number;
  /** But don't wait longer than this. Default 30,000. */
  maxWait?: number;
  /** Ask at most this many times. Default: no limit. */
  limit?: number;
}

/** A short set of questions that interrupts the task, such as "How do you feel right now?". */
export interface Probe {
  /** snake_case, such as `feelings`. Recorded with every answer. */
  id: string;
  /** The heading, such as `How do you feel right now?`. */
  title: string;
  /** A sentence under the heading. */
  text?: string;
  items: readonly ProbeItem[];
  /** Every question needs an answer. Default false: one is enough. */
  requireAll?: boolean;
  /** Participants may skip the probe. Default true. */
  skippable?: boolean;
  /** Close it unanswered after this many milliseconds of task time. Default: never. */
  timeout?: number;
  /** Ask it by itself at intervals. Without a schedule, ask it with `useProbes().ask()`. */
  schedule?: ProbeSchedule;
}

/** What was recorded about one probe. */
export interface ProbeResult {
  probe: string;
  /** `answered`, `skipped`, or `timeout` if nobody answered in time. */
  outcome: 'answered' | 'skipped' | 'timeout';
  /** Item id → the value chosen, or null. */
  answers: Readonly<Record<string, number | string | null>>;
  /** Session time when it appeared. */
  t: number;
  /** Milliseconds from appearing to the answer. Includes any pause in between (see `paused`). */
  rt: number;
  /** The study was paused while the probe was open. */
  paused: boolean;
}

/** Keys of the marker data that probes write themselves, so no item can be called that. */
export const PROBE_KEYS: readonly string[] = [
  'probe',
  'trigger',
  'reason',
  'outcome',
  'rt',
  'paused',
];

const SNAKE = /^[a-z][a-z0-9_]*$/;

/** Throw on a probe that can't work, so mistakes show up while the study is being built. */
export function checkProbes(probes: readonly Probe[]): void {
  const ids = new Set<string>();
  for (const probe of probes) {
    const where = `probe "${probe.id}"`;
    if (!SNAKE.test(probe.id)) throw new TypeError(`${where}: id must be snake_case`);
    if (ids.has(probe.id)) throw new TypeError(`${where}: two probes share this id`);
    ids.add(probe.id);
    if (!probe.items.length) throw new TypeError(`${where}: needs at least one item`);
    if (probe.timeout !== undefined) positive(probe.timeout, `${where}: timeout`);
    const items = new Set<string>();
    for (const item of probe.items) {
      const at = `${where}, item "${item.id}"`;
      if (!SNAKE.test(item.id)) throw new TypeError(`${at}: id must be snake_case`);
      if (PROBE_KEYS.includes(item.id)) throw new TypeError(`${at}: "${item.id}" is reserved`);
      if (items.has(item.id)) throw new TypeError(`${at}: two items share this id`);
      items.add(item.id);
      if (item.type === 'choice') {
        if (item.options.length < 2) throw new TypeError(`${at}: needs at least two options`);
        if (new Set(item.options.map((o) => o.value)).size !== item.options.length)
          throw new TypeError(`${at}: two options share a value`);
      } else {
        const points = scalePoints(item);
        if (!(Number.isInteger(points) && points >= 2 && points <= 11))
          throw new TypeError(`${at}: points must be a whole number from 2 to 11`);
        if (item.labels && item.points !== undefined && item.labels.length !== item.points)
          throw new TypeError(`${at}: give one label per point`);
        if (item.start !== undefined && !Number.isInteger(item.start))
          throw new TypeError(`${at}: start must be a whole number`);
      }
    }
    if (probe.schedule) checkSchedule(probe.schedule, `${where}: schedule`);
  }
}

export function scalePoints(item: ProbeScale): number {
  return item.labels?.length ?? item.points ?? 5;
}

function checkSchedule(s: ProbeSchedule, where: string): void {
  positive(s.every, `${where}.every`);
  const jitter = s.jitter ?? 0;
  if (!(jitter >= 0 && jitter < s.every))
    throw new TypeError(`${where}.jitter must be at least 0 and less than every`);
  for (const key of ['first', 'quiet', 'maxWait'] as const) {
    const value = s[key];
    if (value !== undefined && !(Number.isFinite(value) && value >= 0))
      throw new TypeError(`${where}.${key} must be 0 or more`);
  }
  if (s.limit !== undefined && !(Number.isInteger(s.limit) && s.limit > 0))
    throw new TypeError(`${where}.limit must be a whole number above 0`);
}

function positive(value: number, what: string): void {
  if (!(Number.isFinite(value) && value > 0)) throw new TypeError(`${what} must be above 0`);
}

interface Plan {
  readonly id: string;
  readonly every: number;
  readonly jitter: number;
  readonly quiet: number;
  readonly maxWait: number;
  readonly limit: number;
  /** Task time at which it's due. */
  due: number;
  asked: number;
}

/**
 * Decides when scheduled probes are due. The host tells it how much task time passed (only time
 * spent recording, with no probe on screen) and how long ago the participant last typed or clicked.
 */
export class ProbeScheduler {
  #time = 0;
  readonly #plans: Plan[];
  readonly #random: () => number;

  constructor(probes: readonly Probe[], random: () => number = Math.random) {
    this.#random = random;
    this.#plans = probes.flatMap((p) => {
      const s = p.schedule;
      if (!s) return [];
      const plan: Plan = {
        id: p.id,
        every: s.every,
        jitter: s.jitter ?? 0,
        quiet: s.quiet ?? 2000,
        maxWait: s.maxWait ?? 30_000,
        limit: s.limit ?? Infinity,
        due: 0,
        asked: 0,
      };
      plan.due = s.first ?? this.#interval(plan);
      return [plan];
    });
  }

  /** True if any probe is scheduled. */
  get active(): boolean {
    return this.#plans.length > 0;
  }

  /** Task time passed. */
  advance(ms: number): void {
    if (ms > 0) this.#time += ms;
  }

  /**
   * The probe to ask now, or null. `sinceInput` is how long ago, in milliseconds, the participant
   * last typed or clicked.
   */
  next(sinceInput: number): string | null {
    for (const plan of this.#plans) {
      if (plan.asked >= plan.limit || this.#time < plan.due) continue;
      if (sinceInput >= plan.quiet || this.#time - plan.due >= plan.maxWait) return plan.id;
    }
    return null;
  }

  /** A probe appeared. Its countdown starts again; on a schedule, it counts towards the limit. */
  shown(id: string, scheduled: boolean): void {
    const plan = this.#plans.find((p) => p.id === id);
    if (!plan) return;
    if (scheduled) plan.asked++;
    plan.due = this.#time + this.#interval(plan);
  }

  #interval(plan: Plan): number {
    return plan.every + (this.#random() * 2 - 1) * plan.jitter;
  }
}
