import Link from 'next/link';
import type { ReactNode } from 'react';

const CODE = `<Study
  title="Reading study"
  config={(participantId) => ({
    studyId: 'reading-2026',
    participantId,
    sensors: [page(), pointer(), keyboard(), face()],
    sinks: [httpSink({ url: 'https://data.your-lab.org' })],
  })}
  consent={{ textVersion: 'ethics-v3', information: <Information /> }}
>
  <ReadingTask />
</Study>`;

export default function Home(): ReactNode {
  return (
    <main className="page">
      <p className="name">multimodal-study-kit</p>
      <h1>Record how people read, point, type and look in any web study</h1>
      <p className="lead">
        Everything lands on one clock. Video is analysed on the participant’s own device and never
        leaves it.
      </p>
      <p>
        <Link className="call" href="/study/?pid=demo">
          Try the example study
        </Link>
      </p>
      <p className="quiet">
        About two minutes. The camera is optional
        {process.env.NEXT_PUBLIC_UPLOAD_URL ? '.' : ', and nothing is sent anywhere.'}
      </p>

      <h2>Add it to your own study</h2>
      <p>
        You write the task. Consent, camera setup, pausing, saving and leaving the study are
        included, and worded for participants.
      </p>
      <pre tabIndex={0} aria-label="Example code">
        <code>{CODE}</code>
      </pre>

      <h2>See what was recorded</h2>
      <p>
        <Link href="/view/">Open a recording</Link> to check it and look at every moment. It stays
        on your computer.
      </p>
    </main>
  );
}
