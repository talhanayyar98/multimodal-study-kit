/** Checks for everything that comes from the network, before it's used in a file name. */

/** A request this server can't accept. The message is safe to send back. */
export class RequestError extends Error {
  override readonly name = 'RequestError';
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
const STREAM = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const MAX_STREAM_LENGTH = 128;
const MAX_SEQ = 10_000_000;

export interface PartId {
  stream: string;
  seq: number;
}

export interface FileEntry {
  path: string;
  stream: string;
  header: string;
  parts: number[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStream(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_STREAM_LENGTH && STREAM.test(value);
}

function isSeq(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_SEQ;
}

export function parseParts(body: unknown): (PartId & { text: string })[] {
  const parts = isRecord(body) ? body.parts : null;
  if (!Array.isArray(parts)) throw new RequestError(400, 'expected { parts: […] }');
  return parts.map((p: unknown) => {
    if (!isRecord(p) || !isStream(p.stream) || !isSeq(p.seq) || typeof p.text !== 'string')
      throw new RequestError(400, 'a part needs a stream, a seq and a text');
    return { stream: p.stream, seq: p.seq, text: p.text };
  });
}

export function parseFiles(value: unknown): FileEntry[] {
  if (!Array.isArray(value)) throw new RequestError(400, 'expected a list of files');
  return value.map((f: unknown) => {
    if (!isRecord(f) || !isStream(f.stream) || typeof f.header !== 'string')
      throw new RequestError(400, 'a file needs a stream and a header');
    const path = f.path;
    if (path !== `streams/${f.stream}.csv` && path !== `streams/${f.stream}.jsonl`)
      throw new RequestError(400, `unexpected path for ${f.stream}`);
    const parts: unknown = f.parts ?? [];
    if (!Array.isArray(parts) || !parts.every(isSeq))
      throw new RequestError(400, `bad part numbers for ${f.stream}`);
    return { path, stream: f.stream, header: f.header, parts };
  });
}
