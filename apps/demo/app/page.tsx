import { SensorIcon } from '@mmstudykit/react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Brand } from '../components/brand';
import { Code } from '../components/code';
import { Recorder } from '../components/recorder';
import { COLAB, REPOSITORY } from '../lib/site';

const CODE = `<Study
  title="Reading study"
  config={(participantId) => ({
    studyId: 'reading-2026',
    participantId,
    sensors: [page(), pointer(), keyboard(), face()],
    sinks: [httpSink({ url: 'https://data.your-lab.org' })],
  })}
  consent={{
    textVersion: 'ethics-v3',
    information: <Information />,
  }}
>
  <ReadingTask />
</Study>`;

const SENSORS = [
  {
    id: 'face',
    name: 'Camera',
    records: 'Head position, blinks and facial movements, 15 times per second.',
    never: 'The picture or the video.',
  },
  {
    id: 'pointer',
    name: 'Mouse, touch and pen',
    records: 'Where the pointer is on the page, and every press and release.',
    never: 'The text under the pointer.',
  },
  {
    id: 'keyboard',
    name: 'Keyboard',
    records: 'When each key goes down and up, and whether it’s a letter, a digit or another kind.',
    never: 'What was typed, unless a participant agrees to it.',
  },
  {
    id: 'page',
    name: 'Page',
    records: 'Scrolling, the size of the window, and when someone switches to another tab.',
    never: 'Addresses, or what happens in other tabs.',
  },
];

const INCLUDED = [
  ['Consent', 'Every sensor is explained, and nothing is ticked in advance.'],
  ['Camera check', 'People see themselves, and the one thing to improve.'],
  ['Pausing', 'The camera goes off and the task is covered.'],
  ['Reloading', 'The recording continues in the same session.'],
  ['Saving', 'Without internet, the answers wait on the device.'],
  ['Leaving', 'Two clicks delete everything recorded so far.'],
];

export default function Home(): ReactNode {
  return (
    <>
      <header className="top field">
        <Brand />
        <nav>
          <Link href="/view/">Open a recording</Link>
          <a href={REPOSITORY}>GitHub</a>
        </nav>
      </header>
      <main>
        <section className="hero field">
          <h1>Record how people read, point, type and look in any web study</h1>
          <div>
            <p className="lead">
              Everything lands on one clock. Video is analysed on the participant’s own device and
              never leaves it.
            </p>
            <Link className="call" href="/study/?pid=demo">
              Try the example study
            </Link>
            <p>
              About two minutes. The camera is optional
              {process.env.NEXT_PUBLIC_UPLOAD_URL
                ? '.'
                : ', and nothing is sent anywhere.'} Also{' '}
              <Link href="/study/?pid=demo&lang=fi" lang="fi">
                suomeksi
              </Link>
              .
            </p>
          </div>
        </section>
        <Recorder />

        <section className="band">
          <h2>What each sensor records, and what it never does</h2>
          <ul className="sensors">
            {SENSORS.map(({ id, name, records, never }) => (
              <li key={id} data-sensor={id}>
                <SensorIcon sensorId={id} />
                <h3>{name}</h3>
                <p>{records}</p>
                <p>
                  <strong>Never:</strong> {never}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section className="band build">
          <div>
            <h2>You write the task. The rest is included.</h2>
            <dl>
              {INCLUDED.map(([name, text]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </div>
          <Code>{CODE}</Code>
        </section>

        <section className="band field closing">
          <h2>Then look at every moment of it</h2>
          <div>
            <p className="lead">
              Open a recording to see what’s missing, zoom in on any second, and get the Python code
              to analyse it. It stays on your computer.
            </p>
            <Link className="call" href="/view/">
              Open a recording
            </Link>
            <p>
              No recording yet? <Link href="/view/?example=reading">Look at an example</Link>, or
              analyse it in Python, in your browser: <a href={COLAB}>open the notebook in Colab</a>.
            </p>
          </div>
        </section>
      </main>
    </>
  );
}
