/**
 * Privacy e2e harness page: a real study configuration (face + pointer + keyboard) with an upload
 * sink, plus a storage dump the test can inspect. Bundled by the e2e test with esbuild.
 */
import { bundleToZip, createSession } from '@mmstudykit/core';
import type { Session, Sink } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { pointer } from '@mmstudykit/sensors/pointer';

import { storedData } from './scan.js';

const uploadSink: Sink = {
  name: 'upload',
  async onEnd(bundle) {
    const zip = await bundleToZip(bundle);
    const res = await fetch('/upload', {
      method: 'POST',
      body: zip,
      headers: { 'content-type': 'application/zip' },
    });
    if (!res.ok) throw new Error(`upload failed: ${res.status}`);
  },
};

let session: Session | null = null;

Object.assign(window, {
  harness: {
    async start(participantId: string) {
      session = await createSession({
        studyId: 'privacy-e2e',
        participantId,
        sensors: [face({ fps: 15 }), pointer(), keyboard()],
        sinks: [uploadSink],
      });
      await session.consent({ textVersion: 'e2e-1', granted: ['face', 'pointer', 'keyboard'] });
      return session.start();
    },
    async end() {
      if (!session) throw new Error('not started');
      const r = await session.end();
      return { sinks: r.sinks, localDataDeleted: r.localDataDeleted };
    },
    async storage() {
      if (session?.state === 'running') await session.flush();
      return storedData();
    },
  },
});
document.body.dataset.ready = '1';
