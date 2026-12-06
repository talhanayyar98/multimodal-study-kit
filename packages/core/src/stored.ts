import { buildBundle } from './export/bundle.js';
import type { Session } from './session.js';
import { runSinks } from './sinks.js';
import type { Sink, SinkResult } from './sinks.js';
import { openIndexedDbStore } from './store/indexeddb.js';
import type { ChunkStore, SessionRecord } from './store/types.js';

/** A session whose data is still in this browser. */
export interface StoredSession {
  readonly id: string;
  readonly studyId: string;
  readonly participantId: string;
  /** `undelivered`: finished, but a sink failed. `unfinished`: never ended (tab closed, crash). */
  readonly status: 'undelivered' | 'unfinished';
  /** ISO time of the first start, or null if recording never began. */
  readonly startedAt: string | null;
  /** When data was last saved (Unix ms), or null if recording never began. */
  readonly lastSeenAt: number | null;
  /** Deliver the data (unfinished sessions as `incomplete`), then delete it here. */
  deliver(sinks: readonly Sink[]): Promise<SinkResult[]>;
  /** Delete the data in this browser. */
  delete(): Promise<void>;
}

/** A session saved more recently than this may still be recording in another tab. */
const ACTIVE_MS = 60_000;

/**
 * Sessions left behind in this browser: uploads that failed, tabs that were closed mid-study, lab
 * computers where the next participant started. Sessions that may still be recording in another
 * tab are left out. Deliver or delete what you find, since it's participant data.
 */
export async function listStoredSessions(
  options: {
    studyId?: string;
    /** A custom store, if your sessions use one. Default: the toolkit's IndexedDB database. */
    storage?: ChunkStore;
    /** Leave this one out, e.g. the session you just created. */
    except?: Pick<Session, 'id'>;
  } = {},
): Promise<StoredSession[]> {
  const store = options.storage ?? (await openIndexedDbStore());
  if (!store) return [];
  const records = await store.list();
  return records
    .filter((r) => options.studyId === undefined || r.studyId === options.studyId)
    .filter((r) => r.id !== options.except?.id)
    .filter((r) => r.state === 'ended' || Date.now() - lastActivity(r) > ACTIVE_MS)
    .map((r): StoredSession => {
      const ended = r.state === 'ended';
      return {
        id: r.id,
        studyId: r.studyId,
        participantId: r.participantId,
        status: ended ? 'undelivered' : 'unfinished',
        startedAt: r.startedAt,
        lastSeenAt: r.lastSeen?.wallClockMs ?? null,
        async deliver(sinks) {
          if (!r.clock) throw new Error('nothing to deliver: recording never started');
          const bundle = await buildBundle(store, r, ended ? 'completed' : 'incomplete');
          const results = await runSinks(sinks, (s) => s.onEnd?.(bundle));
          if (results.every((s) => s.ok)) await store.delete(r.id);
          return results;
        },
        delete: () => store.delete(r.id),
      };
    });
}

function lastActivity(r: SessionRecord): number {
  return r.lastSeen?.wallClockMs ?? Date.parse(r.consent.decidedAt);
}
