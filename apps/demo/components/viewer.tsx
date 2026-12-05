'use client';
import Link from 'next/link';
import { Suspense, use, useDeferredValue, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';

import { clock, duration, firstAt } from '../lib/draw';
import { finished } from '../lib/finished';
import { loadLane, numberColumns, open } from '../lib/open';
import type { Opened } from '../lib/open';
import { droppedFiles, findRecordings, tooLarge } from '../lib/recording';
import type { Files, Recording } from '../lib/recording';
import { Brand } from './brand';
import { Code } from './code';
import { Timeline, useView } from './timeline';

const when = (recording: Recording) =>
  new Date(recording.manifest.session.startedAt).toLocaleString('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
  });

/** Opens recordings on this computer. Nothing is uploaded. */
export function Viewer(): ReactNode {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [status, setStatus] = useState(finished.zip ? 'Opening…' : '');
  const [over, setOver] = useState(false);
  const zip = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  async function load(files: Files | Promise<Files>): Promise<void> {
    try {
      const found = await findRecordings(await files);
      if (found[0]) setOpened(await open(found[0]));
      setRecordings(found);
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }
  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // So that choosing the same file again counts as a change.
    event.target.value = '';
    if (!files.length) return;
    setStatus('Opening…');
    void load(new Map(files.map((f) => [f.webkitRelativePath || f.name, f])));
  };

  useEffect(() => {
    const { zip: latest } = finished;
    if (latest) void Promise.resolve(new Map([[latest.name, latest]])).then(load);
  }, []);

  // The whole page takes drops: next to the box, the browser would leave the page for the file.
  useEffect(() => {
    const drag = (event: DragEvent) => {
      event.preventDefault();
      setOver(event.type === 'dragover');
      if (event.type === 'drop' && event.dataTransfer) {
        setStatus('Opening…');
        void load(droppedFiles(event.dataTransfer));
      }
    };
    const types = ['dragover', 'dragleave', 'drop'] as const;
    for (const type of types) addEventListener(type, drag);
    return () => {
      for (const type of types) removeEventListener(type, drag);
    };
  }, []);

  return (
    <>
      <header>
        <Brand />
        {opened && recordings.length > 1 && (
          <label>
            Recording{' '}
            <select
              value={recordings.indexOf(opened.recording)}
              onChange={(event) => {
                const next = recordings[Number(event.target.value)];
                if (next) void open(next).then(setOpened);
              }}
            >
              {recordings.map((r, i) => (
                <option key={r.manifest.session.id} value={i}>
                  {r.manifest.session.participantId}, {when(r)}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {opened && <Details key={opened.recording.manifest.session.id} {...opened} />}
      <section className={over ? 'drop over' : 'drop'}>
        {opened ? <h2>Open another recording</h2> : <h1>Look at a recording</h1>}
        <p>Drop it anywhere on this page: the zip file, its folder, or a folder with many.</p>
        <p>
          <button type="button" className="call" onClick={() => zip.current?.click()}>
            Choose a zip file
          </button>{' '}
          <button type="button" className="call plain" onClick={() => folder.current?.click()}>
            Choose a folder
          </button>
        </p>
        <p className="quiet">
          It’s read on this computer and isn’t uploaded.{' '}
          {!opened && (
            <>
              No recording yet? <Link href="/study/?pid=demo">Try the example study</Link>.
            </>
          )}
        </p>
        <input ref={zip} type="file" accept=".zip" multiple hidden onChange={chosen} />
        <input ref={folder} type="file" webkitdirectory="" hidden onChange={chosen} />
      </section>
      <p role="status" className="status">
        {status}
      </p>
    </>
  );
}

function Details({ recording, gaps, findings, markers, lanes: usual }: Opened): ReactNode {
  const { session, study, environment, streams } = recording.manifest;
  const view = useView(Math.max(1, recording.durationMs));
  const [lanes, setLanes] = useState(usual);
  const [measure, setMeasure] = useState('');
  const top = useRef<HTMLHeadingElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const goTo = (moment: number, from: number, to: number) => {
    view.pick(moment);
    view.show(from, to);
    timeline.current?.scrollIntoView({ block: 'nearest' });
  };

  // So that a screen reader or someone who scrolled down notices the new recording.
  useEffect(() => {
    top.current?.focus();
  }, []);

  return (
    <>
      <h1 ref={top} tabIndex={-1}>
        {session.participantId}
      </h1>
      <dl className="facts">
        {[
          ['Study', study.id],
          ['Recorded', when(recording)],
          ['Length', duration(recording.durationMs)],
          ['Browser', `${environment.browser.name}, ${environment.os.name}`],
        ].map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {session.status === 'withdrawn' ? (
        <p>The participant left the study, so their data was deleted.</p>
      ) : (
        <>
          <section className="panel">
            <h2>What to check</h2>
            {findings.length ? (
              <ul className="findings">
                {findings.map(({ text, at }) => (
                  <li key={text}>
                    {text}{' '}
                    {at && (
                      <button
                        type="button"
                        aria-label={`Show ${clock(at.start)}: ${text}`}
                        onClick={() => {
                          const around = Math.max(5000, at.end - at.start);
                          goTo(at.start, at.start - around, at.end + around);
                        }}
                      >
                        {clock(at.start)}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nothing: there are no pauses, gaps or errors.</p>
            )}
          </section>
          <section className="panel">
            <h2>Timeline</h2>
            <div ref={timeline}>
              <Timeline
                view={view}
                lanes={lanes}
                gaps={gaps}
                markers={markers}
                remove={(lane) => {
                  setLanes(lanes.filter((l) => l !== lane));
                }}
              />
            </div>
            <p className="quiet">
              {gaps.length > 0 && (
                <>
                  <i className="gap" />
                  Interrupted or missing.{' '}
                </>
              )}
              With a mouse, drag across the timeline to zoom in. Scroll sideways to move.
            </p>
            <form
              className="toolbar"
              onSubmit={(event) => {
                event.preventDefault();
                const [stream = '', column = ''] = measure.split(':');
                if (stream && !lanes.some((l) => l.id === measure))
                  void loadLane(recording, stream, column).then((lane) => {
                    setLanes((all) => [...all, lane]);
                  });
              }}
            >
              <label>
                More measures{' '}
                <select
                  value={measure}
                  onChange={(event) => {
                    setMeasure(event.target.value);
                  }}
                >
                  <option value="">Choose one</option>
                  {streams.map(({ name, stats }) => {
                    const columns = stats.count ? numberColumns(recording, name) : [];
                    return (
                      columns.length > 0 && (
                        <optgroup key={name} label={name}>
                          {columns.map((column) => (
                            <option key={column} value={`${name}:${column}`}>
                              {column}
                            </option>
                          ))}
                        </optgroup>
                      )
                    );
                  })}
                </select>
              </label>
              <button type="submit">Add to timeline</button>
            </form>
          </section>
          <section className="panel">
            <h2>Data</h2>
            <Suspense>
              <Data
                recording={recording}
                start={view.start}
                goTo={(t) => {
                  goTo(t, t - 2000, t + 8000);
                }}
              />
            </Suspense>
          </section>
          <section className="panel">
            <h2>Analyse it in Python</h2>
            <Code>{python(recording, markers.at(-1)?.name)}</Code>
          </section>
        </>
      )}
    </>
  );
}

/** Longer streams are shown in parts. */
const MAX_ROWS = 300;
const MAX_CELLS = 5000;

interface DataProps {
  recording: Recording;
  /** Long streams are shown from here on. */
  start: number;
  goTo: (t: number) => void;
}

function Data({ recording, start, goTo }: DataProps): ReactNode {
  const streams = recording.manifest.streams.filter((s) => s.stats.count > 0);
  const [name, setName] = useState(
    () => (streams.find((s) => s.name === 'task.markers') ?? streams[0])?.name ?? '',
  );
  // While another stream loads, the current one stays.
  const shown = useDeferredValue(name);
  const table = use(recording.table(shown));
  const info = streams.find((s) => s.name === shown);
  const count = table.times.length;
  const most = Math.min(MAX_ROWS, Math.ceil(MAX_CELLS / Math.max(1, table.columns.length)));
  const first = count > most ? firstAt(table.times, start) : 0;
  const rows = Array.from({ length: Math.min(most, count - first) }, (_, i) => first + i);

  return (
    <>
      <p>
        <label>
          Show{' '}
          <select
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          >
            {streams.map((s) => (
              <option key={s.name} value={s.name} disabled={tooLarge(s)}>
                {s.name} ({s.stats.count.toLocaleString('en')} rows
                {tooLarge(s) && ', too large to show here'})
              </option>
            ))}
          </select>
        </label>
        {count > most && ` ${most} rows from ${clock(start)} on`}
      </p>
      <div className="rows" tabIndex={0} role="group" aria-label={`Rows of ${shown}`}>
        <table>
          <thead>
            <tr>
              {info?.columns.map((c) => (
                <th key={c.name} scope="col" title={c.description}>
                  {c.name}
                  {c.unit && c.unit !== '1' && ` (${c.unit})`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const t = table.times[i] ?? 0;
              return (
                <tr key={i}>
                  {table.row(i).map((value, column) => (
                    <td key={column}>
                      {column === 0 ? (
                        <button
                          type="button"
                          aria-label={`Show ${String(value)} on the timeline`}
                          onClick={() => {
                            goTo(t);
                          }}
                        >
                          {String(value)}
                        </button>
                      ) : (
                        words(value)
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

const plain = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** A value of a table, with the data of a marker as a list. */
function words(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return plain(value);
  return Object.entries(value)
    .map(([key, v]) => `${key}: ${plain(v)}`)
    .join(', ');
}

/** A start for the analysis, with names from this recording. */
function python(recording: Recording, marker: string | undefined): string {
  const samples = recording.manifest.streams.filter((s) => s.kind === 'samples' && s.stats.count);
  const stream = (samples.find((s) => s.name === 'face.headpose') ?? samples[0])?.name;
  const quote = JSON.stringify;
  return [
    'from mmstudykit import load_session',
    '',
    `session = load_session(${quote(recording.source)})`,
    stream && `session.align(${quote(stream)}, rate_hz=10)  # one row every 100 ms`,
    marker && `session.marker_table(${quote(marker)})  # one row per marker`,
    stream &&
      marker &&
      `session.epochs(${quote(marker)}, (-500, 3000), ${quote(stream)})  # the data around them`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}
