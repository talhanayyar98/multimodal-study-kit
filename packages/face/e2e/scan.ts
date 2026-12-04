/**
 * Looks for pictures where there must be none: in requests, files and browser storage.
 * Used by the face sensor's privacy test and by the demo's.
 */
const IMAGE_SIGNATURES: [string, (b: Uint8Array) => boolean][] = [
  ['JPEG', (b) => indexOfBytes(b, [0xff, 0xd8, 0xff]) >= 0],
  ['PNG', (b) => indexOfBytes(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) >= 0],
  ['GIF', (b) => indexOfBytes(b, ascii('GIF8')) >= 0],
  ['WebP', (b) => indexOfBytes(b, ascii('WEBPVP8')) >= 0],
];
const IMAGE_TEXT = [/data:image\//i, /\/9j\/4/, /iVBORw0KGgo/, /UklGR[\s\S]{0,8}V0VCUA/];

function ascii(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

function indexOfBytes(hay: Uint8Array, needle: number[]): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function imageFindings(label: string, data: Uint8Array | string): string[] {
  const out: string[] = [];
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  for (const [name, test] of IMAGE_SIGNATURES)
    if (test(bytes)) out.push(`${label}: ${name} signature`);
  const text =
    typeof data === 'string' ? data : new TextDecoder('utf-8', { fatal: false }).decode(data);
  for (const re of IMAGE_TEXT) if (re.test(text)) out.push(`${label}: ${String(re)}`);
  return out;
}

/** Every `{__binary}` marker that {@link storedData} put where a binary value was stored. */
export function binaryMarkers(value: unknown, path = '$'): string[] {
  if (!value || typeof value !== 'object') return [];
  if ('__binary' in value) return [`${path}: ${(value as { __binary: string }).__binary}`];
  return Object.entries(value).flatMap(([k, v]) => binaryMarkers(v, `${path}.${k}`));
}

export interface StoredData {
  indexedDB: Record<string, unknown[]>;
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
  caches: Record<string, unknown>;
  opfs: string[];
}

/**
 * Everything this origin has stored, JSON-safe. Runs in the page (`page.evaluate(storedData)`),
 * so it can't use anything from outside its own body.
 */
export async function storedData(): Promise<StoredData> {
  const dump = (value: unknown, depth = 0): unknown => {
    if (depth > 12) return '[deep]';
    if (value === null || typeof value !== 'object') return value;
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer)
      return { __binary: value.constructor.name, bytes: value.byteLength };
    if (value instanceof Blob) return { __binary: 'Blob', bytes: value.size };
    if (Array.isArray(value)) return value.map((v) => dump(v, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, dump(v, depth + 1)]));
  };
  const result = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB request failed'));
      };
    });
  const entries = (storage: Storage) =>
    Object.fromEntries(Object.keys(storage).map((k) => [k, storage.getItem(k) ?? '']));

  const databases: StoredData['indexedDB'] = {};
  const named = 'databases' in indexedDB ? await indexedDB.databases() : [{ name: 'mmstudykit' }];
  for (const { name } of named) {
    if (!name) continue;
    const db = await result(indexedDB.open(name));
    for (const store of db.objectStoreNames) {
      const all: unknown[] = await result(
        db.transaction(store, 'readonly').objectStore(store).getAll(),
      );
      databases[`${name}/${store}`] = all.map((v) => dump(v));
    }
    db.close();
  }
  const cached: StoredData['caches'] = {};
  for (const key of await caches.keys()) {
    const cache = await caches.open(key);
    for (const req of await cache.keys()) cached[`${key} ${req.url}`] = { __binary: 'Response' };
  }
  const opfs: string[] = [];
  // WebKit's private windows, which Playwright uses, have no file storage at all.
  const directory = await navigator.storage.getDirectory().catch(() => null);
  if (directory)
    for await (const name of (directory as unknown as { keys(): AsyncIterable<string> }).keys())
      opfs.push(name);
  return {
    indexedDB: databases,
    localStorage: entries(localStorage),
    sessionStorage: entries(sessionStorage),
    caches: cached,
    opfs,
  };
}
