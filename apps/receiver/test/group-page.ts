/** A member of a group, for group-browsers.test.ts: the test drives it through `window.member`. */
import { createSession, httpSink, timeServer } from '@mmstudykit/core';
import type { Session } from '@mmstudykit/core';

const url = `${location.origin}/study`;
let session: Session | null = null;

const member = {
  async start(participantId: string, group: string): Promise<string> {
    session = await createSession({
      studyId: 'group-e2e',
      participantId,
      group: { id: group },
      referenceClock: timeServer({ url }),
      syncIntervalMs: 1000,
      sinks: [httpSink({ url })],
      storage: 'memory',
    });
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    return session.id;
  },
  mark(i: number): number {
    if (!session) throw new Error('not started');
    return session.mark('tick', { i });
  },
  async end(): Promise<boolean> {
    if (!session) throw new Error('not started');
    const { sinks } = await session.end();
    return sinks.every((s) => s.ok);
  },
};

(globalThis as { member?: typeof member }).member = member;
