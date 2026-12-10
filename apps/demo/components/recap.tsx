'use client';
import { bundleToZip } from '@mmstudykit/core';
import type { SessionBundle, Sink } from '@mmstudykit/core';
import { Screen, SensorIcon } from '@mmstudykit/react';
import Link from 'next/link';
import { useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

import { finished } from '../lib/finished';
import { COLAB } from '../lib/site';
import { useLanguage } from './language';

/** At least half a second each, so a steady 15 frames per second looks steady. */
const BIN_MS = 500;
const MAX_BINS = 90;

/** One row of the timeline: a stream that's easy to recognise for each sensor. */
const ROWS = ['face.frames', 'pointer.move', 'keyboard.keystrokes', 'page.scroll'] as const;

const TEXT = {
  en: {
    rows: {
      'face.frames': ['Camera', 'frame analysed', 'frames analysed'],
      'pointer.move': ['Pointer', 'movement', 'movements'],
      'keyboard.keystrokes': ['Keyboard', 'keystroke', 'keystrokes'],
      'page.scroll': ['Scrolling', 'position', 'positions'],
    },
    /** The task's markers, in words. */
    events: {
      camera_check: 'the camera check ended',
      passage_shown: 'the text appeared',
      passage_done: 'you finished reading',
      probe: 'you said how reading felt',
      question_shown: 'a question appeared',
      choice: 'you picked an answer',
      answered: 'you moved on',
    } as Record<string, string>,
    title: 'Thank you for taking part',
    recorded: 'This is what was recorded. Move along the timeline to see each moment.',
    saved: 'Your answers are saved. You can close this page.',
    researcher: 'See it as a researcher',
    download: 'Download the data',
    colab: ['Then you can analyse it in Python, in your browser: ', 'open the notebook in Colab'],
    back: 'Back to the start page',
    total: (time: string) => `${time} in total`,
    after: (time: string, event: string) => `${time}, after ${event}`,
    moment: 'Moment',
    lines: 'Thin lines are events in the task, such as a question appearing.',
  },
  fi: {
    rows: {
      'face.frames': ['Kamera', 'analysoitu kuva', 'analysoitua kuvaa'],
      'pointer.move': ['Osoitin', 'liike', 'liikettä'],
      'keyboard.keystrokes': ['Näppäimistö', 'näppäily', 'näppäilyä'],
      'page.scroll': ['Vieritys', 'kohta', 'kohtaa'],
    },
    events: {
      camera_check: 'kameran tarkistus päättyi',
      passage_shown: 'teksti tuli näkyviin',
      passage_done: 'lopetit lukemisen',
      probe: 'kerroit, miltä lukeminen tuntui',
      question_shown: 'kysymys tuli näkyviin',
      choice: 'valitsit vastauksen',
      answered: 'siirryit eteenpäin',
    } as Record<string, string>,
    title: 'Kiitos osallistumisestasi',
    recorded: 'Tämä tallennettiin. Liiku aikajanalla, niin näet jokaisen hetken.',
    saved: 'Vastauksesi on tallennettu. Voit sulkea tämän sivun.',
    researcher: 'Katso tutkijan näkymässä',
    download: 'Lataa tiedot',
    colab: ['Sitten voit analysoida ne Pythonilla selaimessasi: ', 'avaa muistikirja Colabissa'],
    back: 'Takaisin aloitussivulle',
    total: (time: string) => `${time} yhteensä`,
    after: (time: string, event: string) => `${time}, viimeksi: ${event}`,
    moment: 'Hetki',
    lines: 'Ohuet viivat ovat tehtävän tapahtumia, kuten kysymyksen ilmestyminen.',
  },
};

interface Row {
  stream: (typeof ROWS)[number];
  sensor: string;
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
    for (const stream of ROWS) {
      const times = await timesOf(bundle, stream);
      if (!times.length) continue;
      const bins = new Array<number>(count).fill(0);
      for (const t of times) {
        const i = Math.min(count - 1, Math.max(0, Math.floor((t / durationMs) * count)));
        bins[i] = (bins[i] ?? 0) + 1;
      }
      rows.push({ stream, sensor: stream.split('.')[0] ?? '', total: times.length, bins });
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
/** The last page: what was just recorded, on the session's own clock. */
export function Recap(): ReactNode {
  const [data] = useState(latest);
  const text = TEXT[useLanguage()];
  return (
    <Screen icon="done" title={text.title}>
      <p>{data ? text.recorded : text.saved}</p>
      {data && <Timeline data={data} />}
      {data && (
        <div className="next">
          <Link className="call" href="/view/">
            {text.researcher}
          </Link>
          <a className="call plain" href={data.url} download={data.filename}>
            {text.download}
          </a>
        </div>
      )}
      {data && (
        <p className="quiet">
          {text.colab[0]}
          <a href={COLAB}>{text.colab[1]}</a>.
        </p>
      )}
      <p>
        <Link href="/">{text.back}</Link>
      </p>
    </Screen>
  );
}

function Timeline({ data }: { data: RecapData }): ReactNode {
  const language = useLanguage();
  const text = TEXT[language];
  const amount = (n: number, stream: Row['stream']) => {
    const [, one, many] = text.rows[stream];
    return `${n.toLocaleString(language)} ${n === 1 ? one : many}`;
  };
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
          ? text.total(clock(data.durationMs))
          : marker
            ? text.after(clock(bin * binMs), text.events[marker.name] ?? marker.name)
            : clock(bin * binMs)}
      </figcaption>
      {data.rows.map((row) => {
        const max = Math.max(...row.bins);
        return (
          <div key={row.stream} className="lane" data-sensor={row.sensor}>
            <SensorIcon sensorId={row.sensor} />
            <strong>{text.rows[row.stream][0]}</strong>
            <span>{amount(bin === null ? row.total : (row.bins[bin] ?? 0), row.stream)}</span>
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
        aria-label={text.moment}
        min={0}
        max={count - 1}
        value={bin ?? 0}
        aria-valuetext={clock((bin ?? 0) * binMs)}
        onChange={(event) => {
          setBin(Number(event.target.value));
        }}
      />
      <p className="quiet">{text.lines}</p>
    </figure>
  );
}
