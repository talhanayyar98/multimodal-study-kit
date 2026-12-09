import { MANIFEST_FORMAT, SCHEMA_VERSION } from '../manifest.js';
import type { SessionManifest, SessionStatus, StreamStats } from '../manifest.js';
import { streamInfo } from '../streams.js';
import type { ResolvedStream } from '../streams.js';
import type { ChunkStore, SessionRecord } from '../store/types.js';
import { CORE_PACKAGE, CORE_VERSION, TOOLKIT_NAME } from '../version.js';
import { csvHeader, csvRow, jsonlRow } from './encode.js';
import { StatsAccumulator } from './stats.js';

/** A numbered block of encoded rows of one stream. The header is not included. */
export interface StreamPart {
  readonly stream: string;
  readonly seq: number;
  readonly text: string;
}

/** One stream file of a bundle, produced lazily from the store. */
export interface BundleFile {
  /** Path inside the bundle folder, e.g. `streams/pointer.move.csv`. */
  readonly path: string;
  readonly stream: string;
  /** The CSV header line, or an empty string for JSONL. */
  readonly header: string;
  /**
   * Numbers of the parts that make up the file, in file order: the file is exactly `header`
   * followed by these parts. A part's number and text never change, so uploads are idempotent.
   */
  readonly parts: readonly number[];
  /** Read the parts in file order, optionally only some of them. */
  read(only?: ReadonlySet<number>): AsyncIterable<StreamPart>;
  /** File contents in pieces (header, then one piece per part). */
  text(): AsyncIterable<string>;
}

/**
 * A finished session, ready for sinks. Files are read from the store on demand, so a sink must
 * read them inside `onEnd`: once every sink succeeded, local data is deleted and reading throws.
 */
export interface SessionBundle {
  readonly sessionId: string;
  /** `session_<sessionId>`: the folder name inside the zip and the default download name. */
  readonly folderName: string;
  readonly manifest: SessionManifest;
  /** The stream files listed in `manifest.streams`, read lazily (the manifest is not included). */
  readonly files: readonly BundleFile[];
}

interface StreamPlan {
  stream: ResolvedStream;
  stats: StreamStats;
  /** Rows arrived out of time order (e.g. keystrokes complete at key-up); sort on export. */
  needsSort: boolean;
  /** Part numbers in file order. */
  parts: number[];
}

/** Rows per part when a stream has to be re-cut because it's sorted on export. */
const SORTED_PART_ROWS = 2000;

const NO_STATS: StreamStats = { count: 0, firstT: null, lastT: null, intervalMs: null };

/** Build the bundle for a finished (or exported-early) session. Reads every stream once for stats. */
export async function buildBundle(
  store: ChunkStore,
  record: SessionRecord,
  status: Exclude<SessionStatus, 'withdrawn'>,
  readable: () => boolean = () => true,
): Promise<SessionBundle> {
  const plans: StreamPlan[] = [];
  for (const { spec, nextSeq } of record.streams)
    plans.push(await planStream(store, record.id, spec, nextSeq));

  const manifest = manifestFor(record, status, store.kind);
  manifest.streams = plans.map((p) => streamInfo(p.stream, p.stats));

  return {
    sessionId: record.id,
    folderName: `session_${record.id}`,
    manifest,
    files: plans.map((plan) => streamFile(store, record.id, plan, readable)),
  };
}

/**
 * The manifest of a session still in progress, cheap enough to build while recording: stream
 * statistics need a pass over all data, so they're placeholders (`count: 0`). Sent by sinks that
 * upload during the session, so an abandoned one can be interpreted (spec/upload-protocol.md).
 */
export function checkpointManifest(
  record: SessionRecord,
  persistence: ChunkStore['kind'],
): SessionManifest {
  const manifest = manifestFor(record, 'incomplete', persistence);
  manifest.streams = record.streams.map(({ spec }) => streamInfo(spec, NO_STATS));
  return manifest;
}

/** The manifest-only stub of a withdrawn session: no streams, withdrawal recorded. */
export function withdrawnManifest(
  record: SessionRecord,
  persistence: ChunkStore['kind'],
): SessionManifest {
  return manifestFor(record, 'withdrawn', persistence);
}

function manifestFor(
  record: SessionRecord,
  status: SessionStatus,
  persistence: ChunkStore['kind'],
): SessionManifest {
  if (!record.clock || !record.startedAt) {
    throw new Error('manifest: session was never started');
  }
  const packages: Record<string, string> = { [CORE_PACKAGE]: CORE_VERSION };
  for (const s of record.sensors) packages[s.package] = s.version;
  const lastSeenT = record.lastSeen?.t ?? null;
  return {
    format: MANIFEST_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    toolkit: { name: TOOLKIT_NAME, version: CORE_VERSION, packages },
    study:
      record.studyVersion === null
        ? { id: record.studyId }
        : { id: record.studyId, version: record.studyVersion },
    session: {
      id: record.id,
      participantId: record.participantId,
      status,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      durationMs: record.endedAt && lastSeenT !== null ? Math.round(lastSeenT * 1000) / 1000 : null,
      pauses: structuredClone(record.pauses),
    },
    ...(record.group && { group: { ...record.group } }),
    clock: {
      timebase: 'session',
      unit: 'ms',
      crossOriginIsolated: record.crossOriginIsolated,
      measuredResolutionMs: record.measuredResolutionMs,
      ...structuredClone(record.clock),
      ...(record.referenceClock && { reference: { ...record.referenceClock } }),
    },
    consent: structuredClone(record.consent),
    environment: { ...structuredClone(record.environment), persistence },
    privacy: { ...record.privacy },
    sensors: structuredClone(record.sensors),
    streams: [],
    quality: structuredClone(record.quality),
  };
}

async function planStream(
  store: ChunkStore,
  sessionId: string,
  stream: ResolvedStream,
  nextSeq: number,
): Promise<StreamPlan> {
  const withIntervals = stream.kind === 'samples';
  const acc = new StatsAccumulator(withIntervals);
  const parts: number[] = [];
  for await (const chunk of store.chunks(sessionId, stream.name)) {
    parts.push(chunk.seq);
    for (const row of chunk.rows) acc.add(row[0] as number);
  }
  if (acc.sorted) return { stream, stats: acc.result(), needsSort: false, parts };

  // Rare: recompute stats over the sorted timestamps, so they describe the file as written.
  const ts: number[] = [];
  for await (const chunk of store.chunks(sessionId, stream.name)) {
    for (const row of chunk.rows) ts.push(row[0] as number);
  }
  ts.sort((a, b) => a - b);
  const sortedAcc = new StatsAccumulator(withIntervals);
  for (const t of ts) sortedAcc.add(t);
  // Sorted rows are cut into new parts, numbered after the stored chunks, so they never collide
  // with parts a sink already uploaded during the session.
  const first = Math.max(nextSeq, (parts.at(-1) ?? -1) + 1);
  const count = Math.ceil(ts.length / SORTED_PART_ROWS);
  return {
    stream,
    stats: sortedAcc.result(),
    needsSort: true,
    parts: Array.from({ length: count }, (_, i) => first + i),
  };
}

/** Encode rows exactly as they appear in the stream's file. */
export function encodeRows(stream: ResolvedStream, rows: readonly unknown[][]): string {
  const encode = stream.format === 'csv' ? csvRow : jsonlRow;
  let text = '';
  for (const row of rows) text += encode(stream.columns, row);
  return text;
}

export function streamHeader(stream: ResolvedStream): string {
  return stream.format === 'csv' ? csvHeader(stream.columns) : '';
}

function streamFile(
  store: ChunkStore,
  sessionId: string,
  plan: StreamPlan,
  readable: () => boolean,
): BundleFile {
  const { stream, parts } = plan;
  const header = streamHeader(stream);
  async function* read(only?: ReadonlySet<number>): AsyncIterable<StreamPart> {
    if (!readable()) {
      throw new Error(
        `bundle file ${stream.file} is no longer readable: local data was deleted after end(). Read files inside Sink.onEnd.`,
      );
    }
    if (plan.needsSort) {
      // Out-of-order streams are small event streams; sort them in memory (stable).
      const rows: unknown[][] = [];
      for await (const chunk of store.chunks(sessionId, stream.name)) rows.push(...chunk.rows);
      rows.sort((a, b) => (a[0] as number) - (b[0] as number));
      for (const [i, seq] of parts.entries()) {
        if (only && !only.has(seq)) continue;
        const slice = rows.slice(i * SORTED_PART_ROWS, (i + 1) * SORTED_PART_ROWS);
        yield { stream: stream.name, seq, text: encodeRows(stream, slice) };
      }
      return;
    }
    for await (const chunk of store.chunks(sessionId, stream.name)) {
      if (only && !only.has(chunk.seq)) continue;
      yield { stream: stream.name, seq: chunk.seq, text: encodeRows(stream, chunk.rows) };
    }
  }
  return {
    path: stream.file,
    stream: stream.name,
    header,
    parts,
    read,
    async *text() {
      const pieces = read();
      let started = false;
      for await (const part of pieces) {
        if (!started && header) yield header;
        started = true;
        yield part.text;
      }
      if (!started && header) yield header;
    },
  };
}
