/**
 * Sessions on disk.
 *
 *   <dataDir>/session_<id>/     finished sessions: manifest.json + streams/ (load_session reads these)
 *   <dataDir>/.incoming/<id>/   parts and the latest checkpoint of sessions still arriving
 *   <dataDir>/.withdrawn/<id>   empty marker: the participant withdrew, refuse anything that follows
 */
import {
  access,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';

import { isRecord, parseFiles, parseParts, RequestError, SESSION_ID } from './parse.js';
import type { FileEntry, PartId } from './parse.js';
import { mergeRows } from './rows.js';

export type Manifest = Record<string, unknown>;

export class SessionStore {
  readonly #dir: string;
  readonly #maxSessionBytes: number;
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(dataDir: string, maxSessionBytes: number) {
    this.#dir = dataDir;
    this.#maxSessionBytes = maxSessionBytes;
  }

  addParts(id: string, body: unknown): Promise<void> {
    return this.#locked(id, async () => {
      const parts = parseParts(body);
      // A request that was on its way when the session completed: everything is already here.
      if (await this.#completed(id)) return;
      const incoming = this.#incoming(id);
      const added = parts.reduce((n, p) => n + Buffer.byteLength(p.text), 0);
      if ((await sizeOf(incoming)) + added > this.#maxSessionBytes)
        throw new RequestError(413, 'this session is larger than the server allows');
      for (const part of parts) {
        const dir = join(incoming, 'parts', part.stream);
        await mkdir(dir, { recursive: true });
        await writeAtomic(join(dir, String(part.seq)), part.text);
      }
    });
  }

  /** Returns the parts that are still missing. An empty list means the request is done. */
  putManifest(id: string, body: unknown): Promise<PartId[]> {
    return this.#locked(id, async () => {
      if (!isRecord(body) || !isRecord(body.manifest)) throw new RequestError(400, 'no manifest');
      const { manifest } = body;
      if (!isRecord(manifest.session) || manifest.session.id !== id)
        throw new RequestError(400, 'the manifest belongs to another session');
      const files = parseFiles(body.files);
      if (await this.#completed(id)) return [];

      if (body.final !== true) {
        await mkdir(this.#incoming(id), { recursive: true });
        await writeAtomic(
          join(this.#incoming(id), 'checkpoint.json'),
          JSON.stringify({ manifest, files }),
        );
        return [];
      }
      const missing: PartId[] = [];
      for (const { stream, parts } of files) {
        const have = new Set(await this.#partNumbers(id, stream));
        for (const seq of parts) if (!have.has(seq)) missing.push({ stream, seq });
      }
      if (missing.length) return missing;

      await this.#publish(id, manifest, files, async (file, write) => {
        await write(file.header);
        for (const seq of file.parts) await write(await this.#part(id, file.stream, seq));
      });
      await rm(this.#incoming(id), { recursive: true, force: true });
      return [];
    });
  }

  withdraw(id: string): Promise<void> {
    // Not behind the withdrawn check: deleting twice is fine.
    return this.#serial(id, async () => {
      await mkdir(join(this.#dir, '.withdrawn'), { recursive: true });
      await writeFile(join(this.#dir, '.withdrawn', id), '');
      await rm(this.#incoming(id), { recursive: true, force: true });
      await rm(this.#final(id), { recursive: true, force: true });
    });
  }

  /**
   * Publish sessions that stopped arriving without finishing (the participant closed the tab) as
   * `incomplete` bundles. Their parts are kept, so a participant who returns can still finish.
   */
  async recover(idleMs: number): Promise<string[]> {
    const recovered: string[] = [];
    for (const id of await list(join(this.#dir, '.incoming'))) {
      if (!SESSION_ID.test(id)) continue;
      const done = await this.#locked(id, async () => {
        const checkpoint = join(this.#incoming(id), 'checkpoint.json');
        if (!(await exists(checkpoint)) || Date.now() - (await newest(this.#incoming(id))) < idleMs)
          return false;
        const { manifest, files } = JSON.parse(await readFile(checkpoint, 'utf8')) as {
          manifest: Manifest & { streams: Record<string, unknown>[] };
          files: FileEntry[];
        };
        await this.#publish(id, manifest, files, async (file, write) => {
          const numbers = await this.#partNumbers(id, file.stream);
          const texts = await Promise.all(numbers.map((seq) => this.#part(id, file.stream, seq)));
          const { text, stats } = mergeRows(texts.join(''), file.path.endsWith('.csv'));
          const info = manifest.streams.find((s) => s.name === file.stream);
          if (info) info.stats = stats; // Checkpoints only carry placeholders.
          await write(file.header);
          await write(text);
        });
        return true;
      });
      if (done) recovered.push(id);
    }
    return recovered;
  }

  // -----------------------------------------------------------------------------------------

  async #publish(
    id: string,
    manifest: Manifest,
    files: readonly FileEntry[],
    fill: (file: FileEntry, write: (text: string) => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const building = `${this.#incoming(id)}.building`;
    await rm(building, { recursive: true, force: true });
    await mkdir(join(building, 'streams'), { recursive: true });
    for (const file of files) {
      const handle = await open(join(building, file.path), 'w');
      try {
        await fill(file, (text) => handle.appendFile(text));
      } finally {
        await handle.close();
      }
    }
    await writeFile(join(building, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    // Only ever a whole bundle under its final name.
    await rm(this.#final(id), { recursive: true, force: true });
    await rename(building, this.#final(id));
  }

  async #completed(id: string): Promise<boolean> {
    const path = join(this.#final(id), 'manifest.json');
    if (!(await exists(path))) return false;
    const manifest = JSON.parse(await readFile(path, 'utf8')) as { session?: { status?: string } };
    return manifest.session?.status === 'completed';
  }

  async #partNumbers(id: string, stream: string): Promise<number[]> {
    const names = await list(join(this.#incoming(id), 'parts', stream));
    return names
      .filter((n) => /^\d+$/.test(n))
      .map(Number)
      .sort((a, b) => a - b);
  }

  #part(id: string, stream: string, seq: number): Promise<string> {
    return readFile(join(this.#incoming(id), 'parts', stream, String(seq)), 'utf8');
  }

  #incoming(id: string): string {
    return join(this.#dir, '.incoming', id);
  }

  #final(id: string): string {
    return join(this.#dir, `session_${id}`);
  }

  async #locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.#serial(id, async () => {
      if (await exists(join(this.#dir, '.withdrawn', id)))
        throw new RequestError(410, 'this session was withdrawn');
      return fn();
    });
  }

  /** One request per session at a time, so an upload can't interleave with a deletion. */
  async #serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    if (!SESSION_ID.test(id)) throw new RequestError(400, 'not a session ID');
    const run = (this.#locks.get(id) ?? Promise.resolve()).then(fn, fn);
    const settled = run.catch(() => undefined);
    this.#locks.set(id, settled);
    try {
      return await run;
    } finally {
      if (this.#locks.get(id) === settled) this.#locks.delete(id);
    }
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function list(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => []);
}

async function filesIn(dir: string): Promise<{ size: number; mtimeMs: number }[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return Promise.all(
    entries.filter((e) => e.isFile()).map((e) => stat(join(e.parentPath, e.name))),
  );
}

async function sizeOf(dir: string): Promise<number> {
  return (await filesIn(dir)).reduce((n, f) => n + f.size, 0);
}

async function newest(dir: string): Promise<number> {
  return (await filesIn(dir)).reduce((t, f) => Math.max(t, f.mtimeMs), 0);
}

async function writeAtomic(path: string, text: string): Promise<void> {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}
