'use client';
import { bundleToZip } from '@mmstudykit/core';
import type { SessionBundle, Sink } from '@mmstudykit/core';
import { Screen, SensorIcon } from '@mmstudykit/react';
import Link from 'next/link';
import { useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

import { finished } from '../lib/finished';

/** At least half a second each, so a steady 15 frames per second looks steady. */
const BIN_MS = 500;
const MAX_BINS = 90;

/** One row of the timeline: a stream that's easy to recognise for each sensor. */
const ROWS = [
  { stream: 'face.frames', label: 'Camera', unit: ['frame analysed', 'frames analysed'] },
  { stream: 'pointer.move', label: 'Pointer', unit: ['movement', 'movements'] },
  { stream: 'keyboard.keystrokes', label: 'Keyboard', unit: ['keystroke', 'keystrokes'] },
  { stream: 'page.scroll', label: 'Scrolling', unit: ['position', 'positions'] },
] as const;

/** The task's markers, in words. */
const EVENTS: Record<string, string> = {
  camera_check: 'the camera check ended',
  passage_shown: 'the text appeared',
  passage_done: 'you finished reading',
  question_shown: 'a question appeared',
  choice: 'you picked an answer',
  answered: 'you moved on',
};

interface Row {
  sensor: string;
  label: string;
  unit: readonly [one: string, many: string];
  total: number;
  bins: number[];
}

interface RecapData {
  durationMs: number;
  rows: Row[];
  markers: { t: number; name: string }[];
  /** Where the browser keeps the finished zip, as long as the page is open. */
  url: string;
  filename: string;
}

let latest: RecapData | null = null;

async function timesOf(bundle: SessionBundle, stream: string): Promise<number[]> {
  const times: number[] = [];
  const file = bundle.files.find((f) => f.stream === stream);
  if (!file) return times;
  for await (const part of file.read())
    for (const line of part.text.split('\n')) if (line) times.push(Number.parseFloat(line));
  return times;
}

/** Keeps the finished session in memory, to show and download it on the last page. */
export const recapSink: Sink = {
  name: 'recap',
  async onEnd(bundle) {
    const durationMs = Math.max(1, bundle.manifest.session.durationMs ?? 1);
    const count = Math.min(MAX_BINS, Math.max(1, Math.ceil(durationMs / BIN_MS)));
    const rows: Row[] = [];
    for (const { stream, label, unit } of ROWS) {
      const times = await timesOf(bundle, stream);
      if (!times.length) continue;
      const bins = new Array<number>(count).fill(0);
      for (const t of times) {
        const i = Math.min(count - 1, Math.max(0, Math.floor((t / durationMs) * count)));
        bins[i] = (bins[i] ?? 0) + 1;
      }
      rows.push({ sensor: stream.split('.')[0] ?? '', label, unit, total: times.length, bins });
    }
    const markers: RecapData['markers'] = [];
    const file = bundle.files.find((f) => f.stream === 'task.markers');
    for await (const part of file?.read() ?? [])
      for (const line of part.text.split('\n'))
        if (line) markers.push(JSON.parse(line) as { t: number; name: string });
    const zip = await bundleToZip(bundle);
    finished.zip = new File([zip], `${bundle.folderName}.zip`);
    latest = {
      durationMs,
      rows,
      markers,
      url: URL.createObjectURL(zip),
      filename: `${bundle.folderName}.zip`,
    };
  },
  onWithdraw() {
    if (latest) URL.revokeObjectURL(latest.url);
    latest = null;
    finished.zip = null;
    return Promise.resolve();
  },
};

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const amount = (n: number, [one, many]: Row['unit']) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** The last page: what was just recorded, on the session's own clock. */
export function Recap(): ReactNode {
  const [data] = useState(latest);
  return (
    <Screen icon="done" title="Thank you for taking part">
      <p>
        {data
          ? 'This is what was recorded. Move along the timeline to see each moment.'
          : 'Your answers are saved. You can close this page.'}
      </p>
      {data && <Timeline data={data} />}
      {data && (
        <div className="next">
          <Link className="call" href="/view/">
            See it as a researcher
          </Link>
          <a className="call plain" href={data.url} download={data.filename}>
            Download the data
          </a>
        </div>
      )}
      <p>
        <Link href="/">Back to the start page</Link>
      </p>
    </Screen>
  );
}

function Timeline({ data }: { data: RecapData }): ReactNode {
  const [bin, setBin] = useState<number | null>(null);
  const count = data.rows[0]?.bins.length ?? 1;
  const binMs = data.durationMs / count;
  const inBin = (t: number) => Math.min(count - 1, Math.floor(t / binMs));
  const marker = bin === null ? undefined : data.markers.findLast((m) => inBin(m.t) <= bin);
  const left = (i: number) => `${((i + 0.5) / count) * 100}%`;
  const point = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.floor(((event.clientX - box.left) / box.width) * count);
    setBin(Math.min(count - 1, Math.max(0, i)));
  };

  return (
    <figure className="timeline recap">
      <figcaption aria-live="off">
        {bin === null
          ? `${clock(data.durationMs)} in total`
          : `${clock(bin * binMs)}${marker ? `, after ${EVENTS[marker.name] ?? marker.name}` : ''}`}
      </figcaption>
      {data.rows.map((row) => {
        const max = Math.max(...row.bins);
        return (
          <div key={row.label} className="lane" data-sensor={row.sensor}>
            <SensorIcon sensorId={row.sensor} />
            <strong>{row.label}</strong>
            <span>{amount(bin === null ? row.total : (row.bins[bin] ?? 0), row.unit)}</span>
            <div
              className="plot"
              onPointerMove={point}
              onPointerDown={point}
              onPointerLeave={() => {
                setBin(null);
              }}
            >
              {data.markers.map((m, i) => (
                <i key={i} className="marker" style={{ left: left(inBin(m.t)) }} />
              ))}
              <svg viewBox={`0 0 ${count} 1`} preserveAspectRatio="none" aria-hidden="true">
                {row.bins.map((n, i) => (
                  <rect key={i} x={i + 0.15} width={0.7} y={1 - n / max} height={n / max} />
                ))}
              </svg>
              {bin !== null && <i className="cursor" style={{ left: left(bin) }} />}
            </div>
          </div>
        );
      })}
      <input
        className="scrub"
        type="range"
        aria-label="Moment"
        min={0}
        max={count - 1}
        value={bin ?? 0}
        aria-valuetext={clock((bin ?? 0) * binMs)}
        onChange={(event) => {
          setBin(Number(event.target.value));
        }}
      />
      <p className="quiet">Thin lines are events in the task, such as a question appearing.</p>
    </figure>
  );
}
