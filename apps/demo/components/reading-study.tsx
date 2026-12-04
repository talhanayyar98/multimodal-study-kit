'use client';
import { httpSink } from '@mmstudykit/core';
import type { SessionConfig } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { Study } from '@mmstudykit/react';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { page } from '@mmstudykit/sensors/page';
import { pointer } from '@mmstudykit/sensors/pointer';
import type { ReactNode } from 'react';

import { Recap, recapSink } from './recap';
import { ReadingTask } from './reading-task';

/** Set it when building to upload sessions, e.g. to apps/receiver. Without it, nothing is sent. */
const uploadUrl = process.env.NEXT_PUBLIC_UPLOAD_URL;

function config(participantId: string): SessionConfig {
  return {
    studyId: 'reading-demo',
    participantId,
    sensors: [page(), pointer(), keyboard(), face({ fps: 15 })],
    sinks: [recapSink, ...(uploadUrl ? [httpSink({ url: uploadUrl })] : [])],
  };
}

export function ReadingStudy(): ReactNode {
  return (
    <main>
      <Study
        title="Reading study"
        config={config}
        consent={{
          textVersion: 'demo-1',
          information: <Information />,
          statements: ['I have read this page, and I take part voluntarily.'],
        }}
        finished={<Recap />}
      >
        <ReadingTask />
      </Study>
    </main>
  );
}

/** In a real study, this is your ethics-approved information sheet. */
function Information(): ReactNode {
  return (
    <>
      <p>
        You’ll read a short text and answer three questions about it. It takes about two minutes.
        You can pause or leave at any time.
      </p>
      <p>
        {uploadUrl
          ? 'When you finish, your answers are sent to the server of whoever runs this example.'
          : 'This is an example. Your data stays in this browser, and you’ll see it at the end.'}
      </p>
    </>
  );
}
