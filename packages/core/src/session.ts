import { SessionClock, browserTimeSource, round3 } from './clock.js';
import type { TimeSource } from './clock.js';
import { CLOCK_SYNC_STREAM, ClockSync, DEFAULT_SYNC_INTERVAL_MS } from './clock-sync.js';
import type { ReferenceClock } from './clock-sync.js';
import { buildConsentRecord, describeSensors, grantedOptionsFor } from './consent.js';
import type { ConsentInput, SessionDisclosure } from './consent.js';
import { detectEnvironment, measureTimerResolution } from './environment.js';
import {
  buildBundle,
  checkpointManifest,
  encodeRows,
  streamHeader,
  withdrawnManifest,
} from './export/bundle.js';
import type { SessionBundle } from './export/bundle.js';
import type {
  ConsentRecord,
  GroupInfo,
  PrivacyFlags,
  SensorInfo,
  SessionManifest,
  SessionMs,
} from './manifest.js';
import { Recorder } from './recorder.js';
import type { RecorderOptions } from './recorder.js';
import type { Sensor, SensorContext, SensorPrivacyFlags, SensorState } from './sensor.js';
import { runSinks } from './sinks.js';
import type { SessionProgress, Sink, SinkResult, WithdrawalNotice } from './sinks.js';
import { openIndexedDbStore } from './store/indexeddb.js';
import { MemoryStore } from './store/memory.js';
import { SupersededError } from './store/types.js';
import type { ChunkStore, SessionRecord, StoredChunk } from './store/types.js';
import { RESERVED_SENSOR_IDS, checkPayload, guardRow, resolveStream } from './streams.js';
import type { ResolvedStream, StreamSpec } from './streams.js';
import { Emitter } from './util/emitter.js';
import { randomId } from './util/id.js';

/**
 * `superseded`: another page resumed this session (e.g. this page came back from the
 * back/forward cache after the participant moved on); this page stopped recording.
 */
export type SessionState =
  'created' | 'consented' | 'running' | 'paused' | 'ended' | 'withdrawn' | 'superseded';

export interface SessionConfig {
  /** Your study's identifier (letters, digits, `._:-`). */
  studyId: string;
  /** Optional study version, recorded in the manifest. */
  studyVersion?: string;
  /**
   * A pseudonymous participant ID that you provide (e.g. from your recruitment platform). The
   * toolkit never derives or collects one. Don't use names or email addresses.
   */
  participantId: string;
  /**
   * The language participants read, as a tag such as `fi` or `en-GB`. Sensors describe what they
   * record in it, if they can, and otherwise in English. The built-in sensors know `en` and `fi`.
   */
  language?: string;
  sensors?: readonly Sensor[];
  sinks?: readonly Sink[];
  /**
   * Take part as a member of a group, such as a pair in a pair-programming study, where each
   * member has their own device and their own session. You provide the IDs, as with
   * `participantId`. Readers put every member's session on one timeline (`load_group` in Python).
   */
  group?: GroupInfo;
  /**
   * A clock every member of a group can read, usually `timeServer({ url })` on the server the data
   * goes to. The session compares its own clock with it while recording (the `clock.sync` stream),
   * so members can be lined up to within milliseconds. Without it, readers line them up by each
   * device's wall clock, which can be tens of milliseconds off, or more.
   */
  referenceClock?: ReferenceClock;
  /** Time between comparisons with `referenceClock` while recording, in ms. Default 30,000. */
  syncIntervalMs?: number;
  /**
   * Where buffered data lives. `'auto'` (default): IndexedDB, falling back to memory when it's
   * unavailable. `'memory'`: never touch IndexedDB (no reload recovery).
   */
  storage?: 'auto' | 'memory' | ChunkStore;
  /** Resume this tab's unfinished session after a reload. Default true. */
  resume?: boolean;
  /** Keep local data after every sink succeeded. Default false (delete it). */
  keepLocalData?: boolean;
  recorder?: RecorderOptions;
  /** Clock anchor interval in ms. Default 10,000. */
  anchorIntervalMs?: number;
  /** Testing hook: replace the browser time source. */
  timeSource?: TimeSource;
}

export interface StartResult {
  started: string[];
  declined: string[];
  failed: { sensorId: string; error: string }[];
}

export interface EndResult {
  manifest: SessionManifest;
  sinks: SinkResult[];
  /** False if a sink failed (or `keepLocalData` is set): `exportBundle()` still works then. */
  localDataDeleted: boolean;
}

export interface WithdrawResult {
  /** The manifest stub (no streams), or null if the session never started. */
  manifest: SessionManifest | null;
  sinks: SinkResult[];
}

export interface MarkOptions {
  /** Session time of a moment that has passed, from `now()` or `nextFrame()`. Default: now. */
  t?: SessionMs;
  /** How `t` was measured. Default `api`: when `mark()` was called. */
  source?: MarkerSource;
}

export type MarkerSource = 'api' | 'frame' | 'jspsych';
const MARKER_SOURCES: readonly MarkerSource[] = ['api', 'frame', 'jspsych'];

export interface SessionEvents {
  state: SessionState;
  quality: { sensorId: string; quality: Record<string, unknown> };
  /** A sensor's status changed. `session.sensors` has the full list. */
  sensor: SensorState;
  warning: { message: string; sensorId?: string };
}

export class SessionStateError extends Error {
  override readonly name = 'SessionStateError';
}

const SESSION_EVENT_TYPES = [
  'start',
  'segment',
  'pause',
  'resume',
  'discontinuity',
  'sensor_started',
  'sensor_failed',
  'sensor_stopped',
  'row_rejected',
  'storage_error',
  'end',
] as const;
type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

const SESSION_EVENTS_STREAM: StreamSpec = {
  name: 'session.events',
  kind: 'events',
  format: 'jsonl',
  nominalRateHz: null,
  timestampSource: 'performance.now',
  columns: [
    {
      name: 'type',
      type: 'enum',
      unit: null,
      description: 'Lifecycle event.',
      enumValues: SESSION_EVENT_TYPES,
    },
    { name: 'data', type: 'object', unit: null, description: 'Event details (type-specific).' },
  ],
};

const MARKERS_STREAM: StreamSpec = {
  name: 'task.markers',
  kind: 'events',
  format: 'jsonl',
  nominalRateHz: null,
  timestampSource: 'per-row (see source)',
  columns: [
    {
      name: 'name',
      type: 'string',
      unit: null,
      description: 'Researcher-chosen marker name.',
      maxLength: 128,
    },
    {
      name: 'source',
      type: 'enum',
      unit: null,
      description:
        'api: when mark() was called. frame: the frame in which something appeared (requestAnimationFrame). jspsych: the frame in which a jsPsych trial appeared.',
      enumValues: MARKER_SOURCES,
    },
    { name: 'data', type: 'object', unit: null, description: 'Researcher-provided payload.' },
  ],
};

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SENSOR_ID = /^[a-z][a-z0-9_]*$/;
/** A BCP 47 language tag, loosely: `fi`, `en-GB`, `zh-Hant-TW`. */
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;
/** Individually logged guard rejections per stream; the rest are counted. */
const LOGGED_REJECTIONS = 10;
const SENSOR_STOP_TIMEOUT_MS = 5000;
const FRAME_TIMEOUT_MS = 1000;

interface Pointer {
  v: 1;
  sessionId: string;
  participantId: string;
  state: 'active' | 'withdrawn';
  /** Withdrawn, but a sink hasn't confirmed that it deleted its copy yet. */
  pending?: boolean;
}

interface SensorRuntime {
  sensor: Sensor;
  info: SensorInfo;
  streams: Map<string, ResolvedStream>;
  abort: AbortController | null;
  running: boolean;
  /** Cleanup after a failed start, so a restart doesn't overlap with it. */
  cleanup: Promise<void>;
}

/**
 * Create a session, or resume this tab's unfinished one after a reload.
 *
 * A resumed session comes back as `consented` with `resumed === true`. Nothing records until you
 * call `start()` again, which continues the same session in a new clock segment.
 *
 * Two other states are possible after a reload. `withdrawn`: the participant withdrew in this tab.
 * `ended`: they had finished, but the data wasn't delivered yet, so call `retryDelivery()`.
 */
export async function createSession(config: SessionConfig): Promise<Session> {
  validateConfig(config);
  const owned = !(config.storage && typeof config.storage === 'object');
  const store = await resolveStore(config.storage);
  const key = pointerKey(config.studyId);
  const writer = randomId();

  if (config.resume !== false) {
    const pointer = readPointer(key);
    if (pointer?.participantId === config.participantId) {
      if (pointer.state === 'withdrawn') {
        return new Session(config, store, owned, writer, {
          kind: 'withdrawn',
          sessionId: pointer.sessionId,
          pending: pointer.pending === true,
        });
      }
      const record = await store.load(pointer.sessionId).catch(() => undefined);
      const sensorIds = (config.sensors ?? [])
        .map((s) => s.id)
        .sort()
        .join(',');
      if (record?.state === 'ended' && record.participantId === config.participantId) {
        record.writer = writer;
        await store.write(record, [], { takeover: true });
        return new Session(config, store, owned, writer, { kind: 'ended', record });
      }
      if (
        record?.studyId === config.studyId &&
        record.participantId === config.participantId &&
        record.sensors
          .map((s) => s.id)
          .sort()
          .join(',') === sensorIds
      ) {
        // Rows the previous page saved synchronously while unloading (see #spill).
        const recovered = takeSpill(record);
        // Take over: from now on, an older page still holding this session can't write to it.
        record.writer = writer;
        await store.write(record, recovered, { takeover: true });
        return new Session(config, store, owned, writer, { kind: 'resumed', record });
      }
    }
    if (pointer) removePointer(key);
  }
  return new Session(config, store, owned, writer, { kind: 'new' });
}

type Origin =
  | { kind: 'new' }
  | { kind: 'resumed'; record: SessionRecord }
  | { kind: 'ended'; record: SessionRecord }
  | { kind: 'withdrawn'; sessionId: string; pending: boolean };

/** One participant run. Create it with {@link createSession}. */
export class Session {
  readonly id: string;
  readonly studyId: string;
  readonly participantId: string;
  /** True if this session was restored after a page reload. */
  readonly resumed: boolean;
  /** The language participants read, from the configuration, or null if none was given. */
  readonly language: string | null;

  readonly #config: SessionConfig;
  readonly #sensors: readonly Sensor[];
  readonly #sinks: readonly Sink[];
  readonly #store: ChunkStore;
  /** Close the store when done only if we opened it. */
  readonly #ownsStore: boolean;
  readonly #writer: string;
  readonly #emitter = new Emitter<SessionEvents>();
  readonly #time: TimeSource;
  readonly #runtimes = new Map<string, SensorRuntime>();
  readonly #builtin = new Map<string, ResolvedStream>();
  readonly #rejections = new Map<string, { count: number; sensorId: string; lastReason: string }>();
  #state: SessionState;
  #record: SessionRecord | null;
  #clock: SessionClock | null = null;
  #recorder: Recorder | null = null;
  #lifecycle: AbortController | null = null;
  #anchorTimer: ReturnType<typeof setInterval> | undefined;
  #sync: ClockSync | null = null;
  #syncWarned = false;
  #endT: SessionMs | null = null;
  #localDeleted = false;
  #spilled = false;
  #sensorStates: readonly SensorState[];
  /** After `end()`: sinks that still have to deliver. */
  #undelivered: readonly Sink[] = [];
  /** Set as soon as `withdraw()` is called: from then on, nothing more goes to sinks. */
  #withdrawing = false;
  /** After `withdraw()`: sinks that haven't confirmed the deletion, and what to tell them. */
  #undeleted: readonly Sink[] = [];
  #notice: WithdrawalNotice | null = null;
  #busy: Promise<unknown> = Promise.resolve();

  /** @internal Use {@link createSession}. */
  constructor(
    config: SessionConfig,
    store: ChunkStore,
    ownsStore: boolean,
    writer: string,
    origin: Origin,
  ) {
    this.#config = config;
    this.#ownsStore = ownsStore;
    this.#writer = writer;
    this.#sensors = config.sensors ?? [];
    this.#sinks = config.sinks ?? [];
    this.#store = store;
    this.#time = config.timeSource ?? browserTimeSource;
    this.studyId = config.studyId;
    this.participantId = config.participantId;
    this.language = config.language ?? null;
    this.resumed = origin.kind === 'resumed';
    this.#builtin.set('session.events', resolveStream('session', SESSION_EVENTS_STREAM));
    this.#builtin.set('task.markers', resolveStream('task', MARKERS_STREAM));
    if (config.referenceClock) {
      this.#builtin.set('clock.sync', resolveStream('clock', CLOCK_SYNC_STREAM));
    }
    this.#sensorStates = this.#sensors.map((s) => ({
      id: s.id,
      title: s.describe(config.language).title,
      status: 'idle',
      hasPreview: 'stream' in s,
      error: null,
      errorCode: null,
    }));

    if (origin.kind === 'resumed') {
      this.id = origin.record.id;
      this.#record = origin.record;
      this.#state = 'consented';
      // A pause still open at reload ends at the last moment the page was alive.
      const open = origin.record.pauses.at(-1);
      if (open?.endT === null) open.endT = origin.record.lastSeen?.t ?? open.startT;
    } else if (origin.kind === 'ended') {
      this.id = origin.record.id;
      this.#record = origin.record;
      this.#state = 'ended';
      this.#undelivered = this.#sinks;
    } else if (origin.kind === 'withdrawn') {
      this.id = origin.sessionId;
      this.#record = null;
      this.#state = 'withdrawn';
      if (origin.pending) {
        this.#undeleted = this.#sinks;
        this.#notice = {
          sessionId: this.id,
          studyId: this.studyId,
          participantId: this.participantId,
          manifest: null,
        };
      }
    } else {
      this.id = randomId();
      this.#record = null;
      this.#state = 'created';
    }
  }

  get state(): SessionState {
    return this.#state;
  }

  /** `indexeddb` or `memory`: where buffered data lives (also in the manifest). */
  get persistence(): ChunkStore['kind'] {
    return this.#store.kind;
  }

  /** The consent record, once `consent()` was called. */
  get consentRecord(): ConsentRecord | null {
    return this.#record ? structuredClone(this.#record.consent) : null;
  }

  /** Every configured sensor and where it stands. A new array whenever something changes. */
  get sensors(): readonly SensorState[] {
    return this.#sensorStates;
  }

  /** True if you configured sinks that still hold data after a withdrawal: call `withdraw()` again. */
  get withdrawalPending(): boolean {
    return this.#undeleted.length > 0;
  }

  /**
   * The live stream of a camera sensor, for a preview on the participant's own screen. Null while
   * it isn't running. Without an id: the first sensor that has one.
   */
  preview(sensorId?: string): MediaStream | null {
    for (const s of this.#sensors) {
      if (sensorId !== undefined && s.id !== sensorId) continue;
      if (s.stream) return s.stream;
    }
    return null;
  }

  on<K extends keyof SessionEvents>(
    event: K,
    listener: (payload: SessionEvents[K]) => void,
  ): () => void {
    return this.#emitter.on(event, listener);
  }

  /** Current session time (ms since start). Throws before `start()`. */
  now(): SessionMs {
    return this.#requireClock().now();
  }

  /**
   * What this configuration records, per sensor, in participant-facing language, plus default
   * text. Show it inside your ethics-approved consent form. In the session's language unless you
   * name another one.
   */
  describe(language: string | undefined = this.#config.language): SessionDisclosure {
    return describeSensors(this.#sensors, language, this.#config.group !== undefined);
  }

  /**
   * Record the participant's consent decision. Only granted sensors (and granted opt-ins) will
   * ever start. Must be called exactly once, before `start()`.
   */
  async consent(input: ConsentInput): Promise<ConsentRecord> {
    this.#expect(['created'], 'consent()');
    const decidedAt = isoAt(this.#time.wallNow());
    const consent = await buildConsentRecord(input, this.#sensors, decidedAt);
    this.#expect(['created'], 'consent()');
    this.#record = {
      v: 1,
      id: this.id,
      writer: this.#writer,
      studyId: this.studyId,
      studyVersion: this.#config.studyVersion ?? null,
      participantId: this.participantId,
      group: this.#config.group ? { ...this.#config.group } : null,
      state: 'consented',
      startedAt: null,
      endedAt: null,
      consent,
      clock: null,
      referenceClock: this.#config.referenceClock
        ? {
            name: this.#config.referenceClock.name,
            intervalMs: this.#config.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS,
          }
        : null,
      lastSeen: null,
      crossOriginIsolated: false,
      measuredResolutionMs: null,
      pauses: [],
      sensors: this.#sensors.map((s) => {
        const info: SensorInfo = {
          id: s.id,
          package: s.package,
          version: s.version,
          enabled: false,
          config: s.config(),
        };
        if (consent.decisions[s.id] !== 'granted') info.notes = ['not started: consent declined'];
        return info;
      }),
      privacy: basePrivacy(),
      environment: detectEnvironment(),
      quality: {},
      streams: [],
    };
    await this.#persist();
    writePointer(pointerKey(this.studyId), {
      v: 1,
      sessionId: this.id,
      participantId: this.participantId,
      state: 'active',
    });
    this.#setState('consented');
    return structuredClone(consent);
  }

  /**
   * Start recording. Only consented sensors start, and sensors that ask for device permissions
   * (the camera) ask here. After a reload, `start()` continues the session in a new clock segment.
   */
  async start(): Promise<StartResult> {
    return this.#exclusive(async () => {
      this.#expect(['consented'], 'start()');
      const record = this.#requireRecord();
      const firstStart = record.clock === null;

      if (firstStart) {
        this.#clock = SessionClock.start(this.#time);
        const segment = this.#clock.snapshot().segments[0];
        record.startedAt = isoAt(segment?.wallClockMs ?? this.#time.wallNow());
        record.crossOriginIsolated =
          (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
        record.measuredResolutionMs = measureTimerResolution(() => this.#time.now());
        record.environment = detectEnvironment();
      } else {
        const lastSeen = record.lastSeen ?? lastAnchor(record);
        this.#clock = SessionClock.resume(record.clock ?? emptyClock(), lastSeen, this.#time);
      }
      record.clock = this.#clock.snapshot();

      const recorder = new Recorder(
        this.#store,
        this.id,
        () => this.#snapshot(),
        (e) => {
          this.#storageError(e);
        },
        this.#config.recorder,
      );
      recorder.onWritten = (chunks) => {
        if (this.#spilled && recorder.unsaved().length === 0) {
          this.#spilled = false;
          removeKey(spillKey(this.id));
        }
        this.#progress(chunks);
      };
      this.#recorder = recorder;
      for (const stream of this.#builtin.values()) this.#registerStream(stream);

      if (firstStart) this.#event('start', { segment: 0 });
      else {
        const seg = record.clock.segments.at(-1);
        const gap = record.clock.discontinuities.at(-1);
        this.#event('segment', {
          index: seg?.index ?? null,
          reason: seg?.reason ?? null,
          gapMs: gap?.magnitudeMs ?? null,
        });
      }

      // Enforcement: a sensor without a recorded 'granted' decision never gets start() called.
      const result: StartResult = { started: [], declined: [], failed: [] };
      const toStart: SensorRuntime[] = [];
      for (const sensor of this.#sensors) {
        const info = record.sensors.find((s) => s.id === sensor.id);
        if (!info) continue;
        if (record.consent.decisions[sensor.id] !== 'granted') {
          result.declined.push(sensor.id);
          this.#sensorState(sensor.id, 'declined');
          continue;
        }
        const runtime: SensorRuntime = {
          sensor,
          info,
          streams: new Map(),
          abort: null,
          running: false,
          cleanup: Promise.resolve(),
        };
        try {
          const granted = grantedOptionsFor(record.consent, sensor.id);
          for (const spec of sensor.streams(granted)) {
            const stream = resolveStream(sensor.id, spec);
            runtime.streams.set(stream.name, stream);
            this.#registerStream(stream);
          }
        } catch (error) {
          this.#sensorFailed(runtime, error, result);
          continue;
        }
        this.#runtimes.set(sensor.id, runtime);
        toStart.push(runtime);
      }

      // Rows may arrive while sensors start (initial snapshots), so we're running from here on.
      this.#state = 'running';
      record.state = 'running';
      await Promise.all(toStart.map((runtime) => this.#startSensor(runtime, result)));
      record.privacy = this.#privacy();

      this.#attachLifecycle();
      recorder.startTimer();
      this.#anchorTimer = setInterval(() => {
        this.#anchor();
      }, this.#config.anchorIntervalMs ?? 10_000);
      this.#startSync();
      await recorder.flush();
      // pause() may have been called while sensors were starting.
      this.#setState(this.#state);
      return result;
    });
  }

  /**
   * Start a sensor again: after it failed (the participant blocked the camera and has now allowed
   * it) or stopped working (the camera was unplugged). Only sensors the participant agreed to.
   */
  async restartSensor(sensorId: string): Promise<SensorState> {
    return this.#exclusive(async () => {
      this.#expect(['running'], 'restartSensor()');
      const runtime = this.#runtimes.get(sensorId);
      if (!runtime) {
        throw new SessionStateError(
          `restartSensor("${sensorId}"): not a sensor the participant agreed to`,
        );
      }
      // If it ran before, it took part in the session even if this restart fails.
      const ranBefore = runtime.info.enabled;
      if (runtime.running) {
        await this.#stopSensor(runtime);
        this.#event('sensor_stopped', { sensor: sensorId });
        const note = 'restarted during the session: its quality summary covers the last run only';
        const notes = (runtime.info.notes ??= []);
        if (!notes.includes(note)) notes.push(note);
      }
      await runtime.cleanup;
      await this.#startSensor(runtime, { started: [], declined: [], failed: [] });
      runtime.info.enabled ||= ranBefore;
      this.#requireRecord().privacy = this.#privacy();
      await this.#recorder?.flush();
      const state = this.#sensorStates.find((s) => s.id === sensorId);
      if (!state) throw new SessionStateError(`restartSensor("${sensorId}"): unknown sensor`);
      return state;
    });
  }

  /** Record a task marker now, or at an earlier moment. Returns its session time. */
  mark(name: string, data?: Record<string, unknown>, options: MarkOptions = {}): SessionMs {
    this.#expect(['running', 'paused'], 'mark()');
    validateMarker(name, data);
    const now = this.now();
    const { t = now, source = 'api' } = options;
    if (!(t >= 0 && t <= now)) throw new RangeError(`mark("${name}"): t must be between 0 and now`);
    this.#append('task.markers', [t, name, source, data ?? null]);
    return t;
  }

  /**
   * Record a marker at the next animation frame: use it right after you render a stimulus, since
   * the stimulus appears on the next frame, not when your code runs. Resolves with the marker's
   * session time (the rAF timestamp; true display onset is 0–1 frame later and needs a photodiode
   * to measure). Falls back to `mark()` (source `api`) when the tab is hidden or no frame arrives
   * within 1 s.
   */
  markOnNextFrame(name: string, data?: Record<string, unknown>): Promise<SessionMs> {
    this.#expect(['running', 'paused'], 'markOnNextFrame()');
    validateMarker(name, data);
    return this.#frame().then((frame) => this.mark(name, data, frame));
  }

  /**
   * The session time of the next animation frame, without recording anything. Use it to mark that
   * moment later, when you know more about it: `mark(name, data, { t })`.
   */
  nextFrame(): Promise<SessionMs> {
    this.#expect(['running', 'paused'], 'nextFrame()');
    return this.#frame().then((frame) => frame.t);
  }

  #frame(): Promise<Required<MarkOptions>> {
    const clock = this.#requireClock();
    const raf = (globalThis as { requestAnimationFrame?: (cb: (ts: number) => void) => number })
      .requestAnimationFrame;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const called = clock.now();
    if (!raf || hidden) return Promise.resolve({ t: called, source: 'api' });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve({ t: clock.now(), source: 'api' });
      }, FRAME_TIMEOUT_MS);
      raf((ts) => {
        clearTimeout(timer);
        // A frame's timestamp is when the browser began it, and that can be before this call. But
        // nothing appears before it was rendered, so reaction times must never come out negative.
        // It can also be slightly ahead of the clock: Firefox rounds `performance.now()` down, but
        // not frame times. Then the next marker would come out earlier than this one.
        const t = Math.min(Math.max(called, clock.fromPerf(ts)), clock.now());
        resolve({ t, source: 'frame' });
      });
    });
  }

  /** Pause recording (participant- or researcher-initiated). Sensors record nothing until `resume()`. */
  pause(): void {
    this.#expect(['running'], 'pause()');
    const record = this.#requireRecord();
    // Sensors pause first, while emits are still accepted, so they can flush pending state.
    for (const r of this.#runtimes.values()) if (r.running) safely(() => r.sensor.pause?.());
    const t = this.now();
    record.pauses.push({ startT: t, endT: null });
    record.state = 'paused';
    this.#state = 'paused';
    this.#sync?.stop();
    this.#event('pause', null, t);
    void this.#recorder?.flush();
    this.#setState('paused');
  }

  resume(): void {
    this.#expect(['paused'], 'resume()');
    const record = this.#requireRecord();
    const t = this.now();
    const open = record.pauses.at(-1);
    if (open) open.endT = t;
    record.state = 'running';
    this.#state = 'running';
    this.#event('resume', null, t);
    this.#sync?.start();
    for (const r of this.#runtimes.values()) if (r.running) safely(() => r.sensor.resume?.());
    void this.#recorder?.flush();
    this.#setState('running');
  }

  /** Flush buffered rows to storage now (e.g. before navigating away). */
  async flush(): Promise<void> {
    await this.#recorder?.flush();
  }

  /**
   * Finish: stop sensors, flush, build the manifest and hand the bundle to every sink. Local data
   * is deleted once every sink has succeeded (unless `keepLocalData`).
   */
  async end(): Promise<EndResult> {
    return this.#exclusive(async () => {
      this.#expect(['running', 'paused'], 'end()');
      const record = this.#requireRecord();
      await this.#stopSensors(true);
      const t = this.now();
      const open = record.pauses.at(-1);
      if (open?.endT === null) open.endT = t;
      this.#summarizeRejections();
      this.#event('end', null, t);
      this.#anchor();
      this.#endT = t;
      record.endedAt = isoAt(this.#time.wallNow());
      record.state = 'ended';
      this.#detach();
      const recorder = this.#requireRecorder();
      recorder.stopTimer();
      await recorder.flush();
      this.#state = 'ended';

      this.#undelivered = this.#sinks;
      removeKey(spillKey(this.id));
      const result = await this.#deliver();
      this.#setState('ended');
      return result;
    });
  }

  /**
   * After an `end()` whose delivery failed: try the failed sinks again. Sinks that succeeded aren't
   * called a second time. The data stays in the browser until delivery succeeds.
   */
  async retryDelivery(): Promise<EndResult> {
    return this.#exclusive(async () => {
      this.#expect(['ended'], 'retryDelivery()');
      if (this.#localDeleted) {
        throw new SessionStateError('retryDelivery(): everything was already delivered');
      }
      return this.#deliver();
    });
  }

  async #deliver(): Promise<EndResult> {
    const bundle = await buildBundle(
      this.#store,
      this.#snapshot(),
      'completed',
      () => !this.#localDeleted,
    );
    const pending = this.#undelivered;
    const sinks = await runSinks(pending, (s) => s.onEnd?.(bundle));
    this.#undelivered = pending.filter((_, i) => !sinks[i]?.ok);
    // Until everything is delivered, this tab remembers the session, so a reload can continue.
    if (this.#undelivered.length)
      return { manifest: bundle.manifest, sinks, localDataDeleted: false };
    removePointer(pointerKey(this.studyId));
    if (this.#config.keepLocalData)
      return { manifest: bundle.manifest, sinks, localDataDeleted: false };
    await this.#store.delete(this.id);
    this.#localDeleted = true;
    this.#closeStore();
    return { manifest: bundle.manifest, sinks, localDataDeleted: true };
  }

  /**
   * Withdraw: stop sensors, delete local data and tell every sink to delete what it holds. Allowed
   * in any state. A later export contains only a manifest stub marked `withdrawn`.
   *
   * If a sink couldn't delete its copy (say, the connection dropped), its result says so and
   * `withdrawalPending` is true. Call `withdraw()` again to retry, also after a reload.
   */
  async withdraw(): Promise<WithdrawResult> {
    this.#withdrawing = true;
    // A camera permission prompt can stay open forever; withdrawing must not wait for it.
    for (const runtime of this.#runtimes.values()) {
      if (this.#sensorStates.find((s) => s.id === runtime.sensor.id)?.status === 'starting')
        runtime.abort?.abort();
    }
    return this.#exclusive(async () => {
      if (this.#state === 'withdrawn') return { manifest: null, sinks: await this.#tellSinks() };
      await this.#stopSensors(false);
      this.#recorder?.discard();
      this.#detach();
      const record = this.#record;
      let manifest: SessionManifest | null = null;
      if (record) {
        const at = isoAt(this.#time.wallNow());
        const t = this.#clock?.now() ?? record.lastSeen?.t ?? 0;
        record.consent.withdrawal = { at, t: round3(t) };
        if (record.clock && record.startedAt) {
          if (this.#clock) record.clock = this.#clock.snapshot();
          record.endedAt = at;
          record.lastSeen = { t, wallClockMs: this.#time.wallNow() };
          const open = record.pauses.at(-1);
          if (open?.endT === null) open.endT = t;
          manifest = withdrawnManifest(record, this.#store.kind);
        }
        if (!this.#localDeleted) {
          await this.#store.delete(this.id).catch((e: unknown) => {
            this.#warn(`withdraw: could not delete local data: ${errorMessage(e)}`);
          });
          this.#localDeleted = true;
        }
      }
      removeKey(spillKey(this.id));
      this.#notice = {
        sessionId: this.id,
        studyId: this.studyId,
        participantId: this.participantId,
        manifest,
      };
      this.#undeleted = record ? this.#sinks : [];
      const sinks = await this.#tellSinks();
      this.#closeStore();
      this.#state = 'withdrawn';
      this.#setState('withdrawn');
      return { manifest, sinks };
    });
  }

  /** Tell sinks to delete their copy, and remember in this tab which ones still have to. */
  async #tellSinks(): Promise<SinkResult[]> {
    const write = () => {
      writePointer(pointerKey(this.studyId), {
        v: 1,
        sessionId: this.id,
        participantId: this.participantId,
        state: 'withdrawn',
        ...(this.#undeleted.length ? { pending: true } : {}),
      });
    };
    write(); // Before the requests: the participant may close or reload the page meanwhile.
    const notice = this.#notice;
    const pending = this.#undeleted;
    if (!notice || !pending.length) return [];
    const sinks = await runSinks(pending, (s) => s.onWithdraw?.(notice));
    this.#undeleted = pending.filter((_, i) => !sinks[i]?.ok);
    write();
    return sinks;
  }

  /**
   * Build a bundle from what's stored so far: `incomplete` while running, `completed` after an
   * `end()` whose local data was kept (a sink failed, or `keepLocalData`). Use it for an "export
   * now" button or to retry delivery.
   */
  async exportBundle(): Promise<SessionBundle> {
    this.#expect(['running', 'paused', 'ended'], 'exportBundle()');
    if (this.#state !== 'ended') await this.#recorder?.flush();
    else if (this.#localDeleted || !(await this.#store.load(this.id).catch(() => undefined))) {
      throw new SessionStateError('exportBundle(): local data was already deleted after end()');
    }
    return buildBundle(
      this.#store,
      this.#snapshot(),
      this.#state === 'ended' ? 'completed' : 'incomplete',
      () => !this.#localDeleted,
    );
  }

  // -------------------------------------------------------------------------------------------

  #context(runtime: SensorRuntime, signal: AbortSignal): SensorContext {
    const clock = this.#requireClock();
    const sensorId = runtime.sensor.id;
    const record = this.#requireRecord();
    return {
      sessionId: this.id,
      clock: { now: () => clock.now(), fromPerf: (ts) => clock.fromPerf(ts) },
      granted: grantedOptionsFor(record.consent, sensorId),
      signal,
      emit: (streamName, row) => {
        if (!runtime.running || signal.aborted || this.#state !== 'running') return false;
        const stream = runtime.streams.get(streamName);
        if (!stream) {
          this.#reject(
            sensorId,
            streamName,
            `stream "${streamName}" is not declared by sensor "${sensorId}"`,
          );
          return false;
        }
        const res = guardRow(stream, row);
        if (!res.ok) {
          this.#reject(sensorId, streamName, res.reason);
          return false;
        }
        this.#append(streamName, res.values);
        return true;
      },
      reportQuality: (quality) => {
        if (!signal.aborted) this.#emitter.emit('quality', { sensorId, quality });
      },
      note: (text) => {
        const notes = (runtime.info.notes ??= []);
        const clipped = text.slice(0, 256);
        if (!notes.includes(clipped)) notes.push(clipped);
      },
    };
  }

  async #startSensor(runtime: SensorRuntime, result: StartResult): Promise<void> {
    const abort = new AbortController();
    runtime.abort = abort;
    runtime.running = true;
    this.#sensorState(runtime.sensor.id, 'starting');
    try {
      await unlessAborted(runtime.sensor.start(this.#context(runtime, abort.signal)), abort.signal);
      runtime.info.enabled = true;
      result.started.push(runtime.sensor.id);
      this.#event('sensor_started', { sensor: runtime.sensor.id });
      this.#sensorState(runtime.sensor.id, 'running');
    } catch (error) {
      this.#sensorFailed(runtime, error, result);
    }
  }

  /** stop() may emit final rows (e.g. keys still held), so emits stay open until it returns. */
  async #stopSensor(runtime: SensorRuntime): Promise<void> {
    try {
      await withTimeout(Promise.resolve(runtime.sensor.stop()), SENSOR_STOP_TIMEOUT_MS);
    } catch (error) {
      this.#warn(`sensor did not stop cleanly: ${errorMessage(error)}`, runtime.sensor.id);
    }
    runtime.running = false;
    runtime.abort?.abort();
    this.#sensorState(runtime.sensor.id, 'stopped');
  }

  #sensorState(id: string, status: SensorState['status'], error: unknown = null): void {
    const before = this.#sensorStates.find((s) => s.id === id);
    if (!before) return;
    const code = (error as { code?: unknown } | null)?.code;
    const next: SensorState = {
      ...before,
      status,
      error: error === null ? null : errorMessage(error),
      errorCode: typeof code === 'string' ? code : null,
    };
    this.#sensorStates = this.#sensorStates.map((s) => (s === before ? next : s));
    this.#emitter.emit('sensor', next);
  }

  /** Hand freshly saved rows to sinks that deliver during the session. */
  #progress(chunks: readonly StoredChunk[]): void {
    const sinks = this.#sinks.filter((s) => 'onProgress' in s);
    const record = this.#record;
    if (this.#withdrawing || !sinks.length || !chunks.length || !record) return;
    const specs = new Map(record.streams.map((s) => [s.spec.name, s.spec]));
    const parts = chunks.flatMap((c) => {
      const spec = specs.get(c.stream);
      return spec ? [{ stream: c.stream, seq: c.seq, text: encodeRows(spec, c.rows) }] : [];
    });
    const progress: SessionProgress = {
      sessionId: this.id,
      parts,
      manifest: () => checkpointManifest(this.#snapshot(), this.#store.kind),
      files: record.streams.map(({ spec }) => ({
        path: spec.file,
        stream: spec.name,
        header: streamHeader(spec),
      })),
    };
    for (const sink of sinks) {
      safely(() => {
        sink.onProgress?.(progress);
      });
    }
  }

  #append(stream: string, row: unknown[]): void {
    this.#recorder?.append(stream, row);
  }

  #registerStream(stream: ResolvedStream): void {
    const record = this.#requireRecord();
    const existing = record.streams.find((s) => s.spec.name === stream.name);
    if (existing) {
      if (JSON.stringify(existing.spec) !== JSON.stringify(stream)) {
        this.#warn(
          `stream "${stream.name}" changed its declaration since the session started`,
          stream.sensor,
        );
        existing.spec = stream;
      }
    } else {
      record.streams.push({ spec: stream, nextSeq: 0 });
    }
    this.#requireRecorder().register(stream.name, existing?.nextSeq ?? 0);
  }

  #event(type: SessionEventType, data: Record<string, unknown> | null, t?: SessionMs): void {
    if (!this.#recorder || !this.#clock) return;
    this.#append('session.events', [t ?? this.#clock.now(), type, data]);
  }

  #reject(sensorId: string, stream: string, reason: string): void {
    const entry = this.#rejections.get(stream) ?? { count: 0, sensorId, lastReason: reason };
    entry.count++;
    entry.lastReason = reason;
    this.#rejections.set(stream, entry);
    if (entry.count <= LOGGED_REJECTIONS) {
      this.#event('row_rejected', { sensor: sensorId, stream, reason: reason.slice(0, 200) });
    }
    if (entry.count === 1) this.#warn(`rejected a row for "${stream}": ${reason}`, sensorId);
  }

  #summarizeRejections(): void {
    for (const [stream, { count, sensorId, lastReason }] of this.#rejections) {
      const runtime = this.#runtimes.get(sensorId);
      if (runtime)
        (runtime.info.notes ??= []).push(
          `${count} row(s) of ${stream} rejected by the sample guard`,
        );
      if (count > LOGGED_REJECTIONS) {
        this.#event('row_rejected', {
          sensor: sensorId,
          stream,
          reason: lastReason.slice(0, 200),
          total: count,
        });
      }
    }
  }

  #sensorFailed(runtime: SensorRuntime, error: unknown, result: StartResult): void {
    const message = errorMessage(error);
    runtime.running = false;
    runtime.abort?.abort();
    runtime.info.enabled = false;
    (runtime.info.notes ??= []).push(`start failed: ${message}`.slice(0, 256));
    result.failed.push({ sensorId: runtime.sensor.id, error: message });
    this.#event('sensor_failed', { sensor: runtime.sensor.id, error: message.slice(0, 200) });
    this.#warn(`sensor failed to start: ${message}`, runtime.sensor.id);
    runtime.cleanup = Promise.resolve()
      .then(() => runtime.sensor.stop())
      .catch(() => undefined);
    this.#sensorState(runtime.sensor.id, 'failed', error);
  }

  async #stopSensors(collectSummaries: boolean): Promise<void> {
    const record = this.#record;
    await Promise.all(
      [...this.#runtimes.values()].map(async (runtime) => {
        if (!runtime.running) return;
        await this.#stopSensor(runtime);
        if (!collectSummaries) return;
        this.#event('sensor_stopped', { sensor: runtime.sensor.id });
        try {
          const summary = runtime.sensor.summary?.();
          if (summary && record && checkPayload(summary) === null)
            record.quality[runtime.sensor.id] = summary;
        } catch {
          // A broken summary shouldn't break end().
        }
      }),
    );
  }

  #privacy(): PrivacyFlags {
    const record = this.#requireRecord();
    const flags = basePrivacy();
    const rank = { none: 0, subset: 1, full: 2 } as const;
    for (const runtime of this.#runtimes.values()) {
      if (!runtime.info.enabled) continue;
      let p: SensorPrivacyFlags = {};
      try {
        p = runtime.sensor.privacy?.(grantedOptionsFor(record.consent, runtime.sensor.id)) ?? {};
      } catch {
        // Treat as no contribution.
      }
      if (p.keyIdentityRecorded) flags.keyIdentityRecorded = true;
      if (
        p.faceLandmarksRecorded &&
        rank[p.faceLandmarksRecorded] > rank[flags.faceLandmarksRecorded]
      ) {
        flags.faceLandmarksRecorded = p.faceLandmarksRecorded;
      }
    }
    return flags;
  }

  #anchor(): void {
    const d = this.#clock?.anchor();
    if (d) this.#event('discontinuity', { kind: d.kind, magnitudeMs: d.magnitudeMs }, d.t);
  }

  /** Compare the session clock with the reference clock while recording, if there is one. */
  #startSync(): void {
    const reference = this.#config.referenceClock;
    const clock = this.#clock;
    if (!reference || !clock) return;
    this.#sync ??= new ClockSync(
      reference,
      () => clock.now(),
      (row) => {
        if (this.#state === 'running') this.#append('clock.sync', row);
      },
      (error) => {
        if (this.#syncWarned) return;
        this.#syncWarned = true;
        this.#warn(`could not read the reference clock: ${errorMessage(error)}`);
      },
      { intervalMs: this.#config.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS },
    );
    if (this.#state === 'running') this.#sync.start();
  }

  /** The clock may have stood still (hidden tab, sleep): compare again, and anchor. */
  #wake(): void {
    this.#anchor();
    this.#sync?.again();
  }

  #attachLifecycle(): void {
    if (typeof document === 'undefined' || typeof addEventListener !== 'function') return;
    const lifecycle = new AbortController();
    this.#lifecycle = lifecycle;
    // Non-capture and registered after the sensors' own listeners, so sensors flush final rows
    // (e.g. keys still held) before the spill below is taken.
    const opts = { signal: lifecycle.signal } as const;
    const flushNow = () => {
      this.#anchor();
      this.#spill();
      void this.#recorder?.flush();
    };
    const wake = () => {
      this.#wake();
    };
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') flushNow();
        else wake();
      },
      opts,
    );
    addEventListener('pagehide', flushNow, opts);
    addEventListener('pageshow', wake, opts);
    // Page Lifecycle API (Chromium): a frozen tab may be discarded without further events.
    document.addEventListener('freeze', flushNow, opts);
    document.addEventListener('resume', wake, opts);
  }

  #detach(): void {
    this.#sync?.stop();
    this.#lifecycle?.abort();
    this.#lifecycle = null;
    if (this.#anchorTimer !== undefined) clearInterval(this.#anchorTimer);
    this.#anchorTimer = undefined;
  }

  /** The record as it should be persisted right now. */
  #snapshot(): SessionRecord {
    const record = this.#requireRecord();
    if (this.#clock) {
      record.clock = this.#clock.snapshot();
      const t = this.#endT ?? this.#clock.now();
      record.lastSeen = { t: round3(t), wallClockMs: this.#time.wallNow() };
    }
    if (this.#recorder) {
      for (const s of record.streams) s.nextSeq = this.#recorder.nextSeq(s.spec.name);
    }
    return record;
  }

  async #persist(): Promise<void> {
    await this.#store.write(this.#snapshot(), []);
  }

  /**
   * Synchronously save every unsaved chunk to sessionStorage. Called when the page may be about
   * to unload: an IndexedDB write started now would be aborted by the unload, but sessionStorage
   * is synchronous and survives a reload of the same tab. Merged back on resume (`takeSpill`).
   */
  #spill(): void {
    const recorder = this.#recorder;
    const clock = this.#clock;
    if (
      !recorder ||
      !clock ||
      this.#state === 'ended' ||
      this.#state === 'withdrawn' ||
      this.#state === 'superseded'
    )
      return;
    const chunks = recorder.unsaved();
    if (!chunks.length) return;
    const spill: Spill = {
      v: 1,
      writer: this.#writer,
      lastSeen: { t: round3(clock.now()), wallClockMs: this.#time.wallNow() },
      chunks,
    };
    this.#spilled = writeKey(spillKey(this.id), JSON.stringify(spill));
  }

  #closeStore(): void {
    if (this.#ownsStore) this.#store.close();
  }

  #storageError(error: unknown): void {
    if (error instanceof SupersededError) {
      this.#supersede();
      return;
    }
    const message = errorMessage(error);
    this.#warn(`storage write failed (will retry): ${message}`);
    this.#event('storage_error', { error: message.slice(0, 200) });
  }

  /** Another page resumed this session: stop recording here without touching stored data. */
  #supersede(): void {
    if (this.#state === 'superseded' || this.#state === 'ended' || this.#state === 'withdrawn')
      return;
    for (const runtime of this.#runtimes.values()) {
      if (!runtime.running) continue;
      runtime.running = false;
      runtime.abort?.abort();
      void Promise.resolve()
        .then(() => runtime.sensor.stop())
        .catch(() => undefined);
    }
    this.#recorder?.discard();
    this.#detach();
    this.#warn('this session was resumed in another page; this page stopped recording');
    this.#setState('superseded');
  }

  #warn(message: string, sensorId?: string): void {
    this.#emitter.emit('warning', sensorId === undefined ? { message } : { message, sensorId });
  }

  #setState(state: SessionState): void {
    this.#state = state;
    this.#emitter.emit('state', state);
  }

  #expect(states: readonly SessionState[], what: string): void {
    if (!states.includes(this.#state)) {
      throw new SessionStateError(
        `${what} is not allowed in state "${this.#state}" (expected ${states.join(' or ')})`,
      );
    }
  }

  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#busy.then(fn, fn);
    this.#busy = run.catch(() => undefined);
    return run;
  }

  #requireRecord(): SessionRecord {
    if (!this.#record) throw new SessionStateError('no consent recorded yet');
    return this.#record;
  }

  #requireClock(): SessionClock {
    if (!this.#clock) throw new SessionStateError('the session clock starts at start()');
    return this.#clock;
  }

  #requireRecorder(): Recorder {
    if (!this.#recorder) throw new SessionStateError('not started');
    return this.#recorder;
  }
}

// ---------------------------------------------------------------------------------------------

/** Whether a study or participant ID is acceptable: 1–128 letters, digits and `. _ : -`. */
export function isValidId(id: string): boolean {
  return IDENTIFIER.test(id);
}

function validateConfig(config: SessionConfig): void {
  if (!IDENTIFIER.test(config.studyId)) {
    throw new TypeError(
      'studyId must be 1–128 characters: letters, digits and . _ : - (starting with a letter or digit)',
    );
  }
  if (typeof config.participantId !== 'string' || !IDENTIFIER.test(config.participantId)) {
    const hint =
      typeof config.participantId === 'string' && config.participantId.includes('@')
        ? ' It looks like an email address: use a pseudonymous ID instead.'
        : '';
    throw new TypeError(
      `participantId must be 1–128 characters: letters, digits and . _ : - (starting with a letter or digit).${hint}`,
    );
  }
  if (config.studyVersion !== undefined && config.studyVersion.length > 64) {
    throw new TypeError('studyVersion is longer than 64 characters');
  }
  if (config.language !== undefined && !LANGUAGE.test(config.language)) {
    throw new TypeError(
      `language "${config.language}" must be a language tag, such as fi or en-GB`,
    );
  }
  const { group, referenceClock, syncIntervalMs } = config;
  if (group !== undefined) {
    if (typeof group.id !== 'string' || !IDENTIFIER.test(group.id)) {
      throw new TypeError(
        'group.id must be 1–128 characters: letters, digits and . _ : - (starting with a letter or digit)',
      );
    }
    if (
      group.role !== undefined &&
      (typeof group.role !== 'string' || !IDENTIFIER.test(group.role))
    ) {
      throw new TypeError(
        'group.role must be 1–128 characters: letters, digits and . _ : - (starting with a letter or digit)',
      );
    }
  }
  if (
    referenceClock !== undefined &&
    (typeof referenceClock.read !== 'function' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(referenceClock.name))
  ) {
    throw new TypeError(
      'referenceClock must have a read() method and a name in lowercase letters, digits and -',
    );
  }
  if (syncIntervalMs !== undefined && !(syncIntervalMs >= 1000 && syncIntervalMs <= 3_600_000)) {
    throw new TypeError('syncIntervalMs must be between 1,000 and 3,600,000');
  }
  const ids = new Set<string>();
  for (const sensor of config.sensors ?? []) {
    if (!SENSOR_ID.test(sensor.id))
      throw new TypeError(`sensor id "${sensor.id}" must be snake_case`);
    if (RESERVED_SENSOR_IDS.has(sensor.id))
      throw new TypeError(`sensor id "${sensor.id}" is reserved`);
    if (ids.has(sensor.id)) throw new TypeError(`two sensors share the id "${sensor.id}"`);
    ids.add(sensor.id);
  }
}

function validateMarker(name: string, data: Record<string, unknown> | undefined): void {
  if (typeof name !== 'string' || !name || name.length > 128) {
    throw new TypeError('marker name must be a non-empty string of at most 128 characters');
  }
  if (data !== undefined) {
    const problem = checkPayload(data);
    if (problem) throw new TypeError(`marker "${name}": data ${problem}`);
  }
}

async function resolveStore(option: SessionConfig['storage']): Promise<ChunkStore> {
  if (option && typeof option === 'object') return option;
  if (option === 'memory') return new MemoryStore();
  return (await openIndexedDbStore()) ?? new MemoryStore();
}

function basePrivacy(): PrivacyFlags {
  return {
    rawVideoPersisted: false,
    rawVideoTransmitted: false,
    keyIdentityRecorded: false,
    faceLandmarksRecorded: 'none',
    participantIdSource: 'researcher',
  };
}

function emptyClock(): NonNullable<SessionRecord['clock']> {
  return { segments: [], anchors: [], discontinuities: [] };
}

function lastAnchor(record: SessionRecord): { t: SessionMs; wallClockMs: number } {
  const a = record.clock?.anchors.at(-1);
  return a ? { t: a.t, wallClockMs: a.wallClockMs } : { t: 0, wallClockMs: Date.now() };
}

function isoAt(unixMs: number): string {
  return new Date(unixMs).toISOString();
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function safely(fn: () => void): void {
  try {
    fn();
  } catch {
    // Sensor pause/resume hooks are best-effort.
  }
}

/** Settle like `started`, or reject as soon as the signal aborts. */
async function unlessAborted(started: Promise<void> | void, signal: AbortSignal): Promise<void> {
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('cancelled while starting'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([started, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms} ms`));
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

// sessionStorage pointer: lets the same tab find its session after a reload. Holds only IDs.

function pointerKey(studyId: string): string {
  return `mmstudykit:${studyId}`;
}

// Unload spill: chunks not yet in IndexedDB when the page was hidden or unloaded.

interface Spill {
  v: 1;
  writer: string;
  lastSeen: { t: SessionMs; wallClockMs: number };
  chunks: StoredChunk[];
}

function spillKey(sessionId: string): string {
  return `mmstudykit:spill:${sessionId}`;
}

/**
 * Read and remove the unload spill of a session, returning the chunks the store doesn't have yet
 * and updating the record's sequence numbers and last-seen time. Chunks and the record are
 * written atomically, so `nextSeq` tells exactly which spilled chunks already made it.
 */
function takeSpill(record: SessionRecord): StoredChunk[] {
  const key = spillKey(record.id);
  const spill = readJson(key) as Spill | null;
  removeKey(key);
  if (spill?.v !== 1 || spill.writer !== record.writer || !Array.isArray(spill.chunks)) return [];
  const recovered: StoredChunk[] = [];
  for (const chunk of spill.chunks) {
    const entry = record.streams.find((s) => s.spec.name === chunk.stream);
    if (!entry || chunk.sessionId !== record.id || chunk.seq < entry.nextSeq) continue;
    recovered.push(chunk);
  }
  for (const chunk of recovered) {
    const entry = record.streams.find((s) => s.spec.name === chunk.stream);
    if (entry) entry.nextSeq = Math.max(entry.nextSeq, chunk.seq + 1);
  }
  if (!record.lastSeen || spill.lastSeen.t > record.lastSeen.t) record.lastSeen = spill.lastSeen;
  return recovered;
}

function readJson(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): boolean {
  try {
    const s = storage();
    if (!s) return false;
    s.setItem(key, value);
    return true;
  } catch {
    return false; // Quota exceeded or storage blocked: the IndexedDB flush is all we have.
  }
}

function removeKey(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Storage blocked.
  }
}

function storage(): Storage | null {
  try {
    return (globalThis as { sessionStorage?: Storage }).sessionStorage ?? null;
  } catch {
    return null; // Access can throw in sandboxed iframes or with storage blocked.
  }
}

function readPointer(key: string): Pointer | null {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Pointer>;
    if (p.v !== 1 || typeof p.sessionId !== 'string' || typeof p.participantId !== 'string')
      return null;
    if (p.state !== 'active' && p.state !== 'withdrawn') return null;
    return p as Pointer;
  } catch {
    return null;
  }
}

function writePointer(key: string, pointer: Pointer): void {
  try {
    storage()?.setItem(key, JSON.stringify(pointer));
  } catch {
    // Without sessionStorage there's no reload recovery; the session itself still works.
  }
}

function removePointer(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // See writePointer.
  }
}
