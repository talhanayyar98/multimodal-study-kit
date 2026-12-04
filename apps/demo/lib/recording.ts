/** Reads recordings (a zip, a folder, or a folder of many) on this computer. */
import { MANIFEST_FORMAT, SCHEMA_VERSION } from '@mmstudykit/core';
import type { SessionManifest, StreamInfo } from '@mmstudykit/core';
import { strFromU8, unzipSync } from 'fflate';

/** Files by path, as they were dropped or chosen. They stay on disk until they're needed. */
export type Files = Map<string, Blob>;

type Read = (path: string) => Promise<string>;

export interface Recording {
  manifest: SessionManifest;
  durationMs: number;
  /** What to load in Python: the zip, or the folder. */
  source: string;
  /** Streams that the manifest lists, but whose file is gone or can't be read. */
  missing: string[];
  /** A stream's rows. Empty if the recording doesn't have it. */
  table: (stream: string) => Promise<Table>;
}

/** A browser can't hold more text than this many numbers take up (a full face mesh can). */
export const tooLarge = (s: StreamInfo): boolean => s.stats.count * s.columns.length > 3e7;

/** The rows of one stream. CSV rows are only split when they're looked at: they can be long. */
export class Table {
  readonly columns: string[];
  readonly times: Float64Array;
  readonly #rows: (string | unknown[])[];

  constructor(info?: StreamInfo, text = '') {
    this.columns = info?.columns.map((c) => c.name) ?? [];
    if (info?.format === 'jsonl')
      this.#rows = text
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const row = JSON.parse(line) as Record<string, unknown>;
          return this.columns.map((name) => row[name]);
        });
    // A quoted value can contain line breaks.
    else this.#rows = (text.match(/(?:[^\n"]+|"[^"]*")+/g) ?? []).slice(1);
    this.times = Float64Array.from(this.#rows, (row) =>
      typeof row === 'string' ? Number.parseFloat(row) : Number(row[0]),
    );
  }

  row(index: number): unknown[] {
    const row = this.#rows[index] ?? [];
    if (typeof row !== 'string') return row;
    if (!row.includes('"')) return row.split(',');
    return Array.from(row.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g), ([, quoted, plain]) =>
      quoted === undefined ? plain : quoted.replaceAll('""', '"'),
    );
  }

  /** One column as numbers. Missing values are NaN. */
  numbers(column: string): Float64Array {
    const at = this.columns.indexOf(column);
    return this.times.map((_, i) => {
      const value = this.row(i)[at];
      return value === '' || value == null ? NaN : Number(value);
    });
  }
}

function within(paths: string[], read: Read, source?: string): Promise<(Recording | null)[]> {
  const all = new Set(paths);
  const manifests = paths.filter((p) => /^(?!__MACOSX\/)(?:.*\/)?manifest\.json$/.test(p));
  return Promise.all(
    manifests.map(async (path) => {
      const text = await read(path);
      // Other programs have files with this name too.
      if (!text.includes(`"${MANIFEST_FORMAT}"`)) return null;
      const manifest = JSON.parse(text) as SessionManifest;
      const major = (version: string) => version.split('.')[0];
      if (major(manifest.schemaVersion) !== major(SCHEMA_VERSION))
        throw new Error(
          `This recording has format ${manifest.schemaVersion}. This page can only read ${SCHEMA_VERSION}.`,
        );
      const root = path.slice(0, -'manifest.json'.length);
      const tables = new Map<string, Promise<Table>>();
      const missing = manifest.streams.filter((s) => !all.has(root + s.file)).map((s) => s.name);
      const load = async (stream: string) => {
        const info = manifest.streams.find((s) => s.name === stream);
        if (!info || missing.includes(stream) || tooLarge(info)) return new Table();
        try {
          return new Table(info, await read(root + info.file));
        } catch {
          missing.push(stream);
          return new Table();
        }
      };
      return {
        manifest,
        durationMs:
          manifest.session.durationMs ??
          Math.max(0, ...manifest.streams.map((s) => s.stats.lastT ?? 0)),
        source: source ?? (root.slice(0, -1) || '.'),
        missing,
        table: (stream) => {
          const table = tables.get(stream) ?? load(stream);
          tables.set(stream, table);
          return table;
        },
      };
    }),
  );
}

async function inZip(name: string, file: Blob): Promise<(Recording | null)[]> {
  const unzip = async (wanted: (path: string) => boolean) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      return unzipSync(bytes, { filter: (entry) => wanted(entry.name) });
    } catch {
      throw new Error(`${name} is damaged. Try downloading or copying it again.`);
    }
  };
  const paths: string[] = [];
  await unzip((path) => {
    paths.push(path);
    return false;
  });
  const read: Read = async (path) =>
    strFromU8((await unzip((p) => p === path))[path] ?? new Uint8Array());
  return within(paths, read, name);
}

/** Every recording in these files, by participant. */
export async function findRecordings(files: Files): Promise<Recording[]> {
  const zips = [...files].filter(([path]) => /\.zip$/i.test(path));
  const found = await Promise.all([
    within([...files.keys()], async (path) => (await files.get(path)?.text()) ?? ''),
    ...zips.map(([path, file]) => inZip(path, file)),
  ]);
  const recordings = found.flat().filter((r) => r !== null);
  if (!recordings.length)
    throw new Error(
      'There’s no recording in there. Choose the zip file that the study saved, or the folder with manifest.json in it.',
    );
  const order = ({ manifest: { session } }: Recording) =>
    `${session.participantId} ${session.startedAt}`;
  return recordings.sort((a, b) => order(a).localeCompare(order(b), 'en', { numeric: true }));
}

/** The files and folders of a drop. */
export async function droppedFiles(data: DataTransfer): Promise<Files> {
  const files: Files = new Map();
  const add = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      files.set(entry.fullPath.slice(1), file);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      // A folder comes in batches. The last one is empty.
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (!batch.length) return;
      await Promise.all(batch.map(add));
    }
  };
  // The list is emptied as soon as the drop event is over, so get every entry first.
  await Promise.all(
    Array.from(data.items, (item) => item.webkitGetAsEntry())
      .filter((entry) => entry !== null)
      .map(add),
  );
  return files;
}
