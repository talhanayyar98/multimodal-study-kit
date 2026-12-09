'use client';
import Link from 'next/link';
import { Suspense, use, useDeferredValue, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';

import { clock, duration, firstAt } from '../lib/draw';
import { finished } from '../lib/finished';
import { findGroups, openGroup } from '../lib/group';
import type { GroupFound, GroupOpened } from '../lib/group';
import { loadLane, numberColumns, open } from '../lib/open';
import type { Opened } from '../lib/open';
import { droppedFiles, findRecordings, tooLarge } from '../lib/recording';
import type { Files, Recording } from '../lib/recording';
import { BASE_PATH, COLAB } from '../lib/site';
import { Brand } from './brand';
import { Code } from './code';
import { Timeline, useView } from './timeline';

const when = (recording: Recording) =>
  new Date(recording.manifest.session.startedAt).toLocaleString('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
  });

/** Recordings that come with the site (examples/data in the repository), by what `?example=` says. */
const EXAMPLES: Record<string, string[]> = {
  reading: ['reading.zip'],
  'pair-1': ['pair-1/P02.zip', 'pair-1/P03.zip'],
};

async function example(name: string): Promise<Files> {
  const files = await Promise.all(
    (EXAMPLES[name] ?? []).map(async (path) => {
      const response = await fetch(`${BASE_PATH}/examples/${path}`);
      if (!response.ok) throw new Error(`The example didn’t load (${String(response.status)}).`);
      return [path, await response.blob()] as const;
    }),
  );
  return new Map(files);
}

/** Opens recordings on this computer. Nothing is uploaded. */
export function Viewer(): ReactNode {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [groups, setGroups] = useState<GroupFound[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [group, setGroup] = useState<GroupOpened | null>(null);
  const [status, setStatus] = useState(finished.zip ? 'Opening…' : '');
  const [over, setOver] = useState(false);
  const zip = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  async function load(files: Files | Promise<Files>): Promise<void> {
    try {
      const found = await findRecordings(await files);
      const together = findGroups(found);
      // Only one group's members: that's what they want to see.
      const [only] = together;
      const present = found.filter((r) => r.manifest.session.status !== 'withdrawn');
      if (only && together.length === 1 && present.every((r) => only.recordings.includes(r))) {
        setGroup(await openGroup(only));
        setOpened(null);
      } else if (found[0]) {
        setOpened(await open(found[0]));
        setGroup(null);
      }
      setRecordings(found);
      setGroups(together);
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

  const openExample = (name: string) => {
    setStatus('Opening…');
    void load(example(name));
  };

  useEffect(() => {
    const { zip: latest } = finished;
    const named = new URLSearchParams(location.search).get('example');
    if (latest) void Promise.resolve(new Map([[latest.name, latest]])).then(load);
    else if (named && named in EXAMPLES)
      void Promise.resolve(named).then((name) => {
        setStatus('Opening…');
        return load(example(name));
      });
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
        {(opened ?? group) && recordings.length > 1 && (
          <label>
            Recording{' '}
            <select
              value={
                group ? `group:${group.id}` : opened ? recordings.indexOf(opened.recording) : ''
              }
              onChange={(event) => {
                const { value } = event.target;
                const together = groups.find((g) => `group:${g.id}` === value);
                if (together)
                  void openGroup(together).then((next) => {
                    setGroup(next);
                    setOpened(null);
                  });
                const next = recordings[Number(value)];
                if (next)
                  void open(next).then((one) => {
                    setOpened(one);
                    setGroup(null);
                  });
              }}
            >
              {groups.map((g) => (
                <option key={g.id} value={`group:${g.id}`}>
                  Group {g.id}:{' '}
                  {g.recordings.map((r) => r.manifest.session.participantId).join(', ')}
                </option>
              ))}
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
      {group && <GroupDetails key={group.id} {...group} />}
      <section className={over ? 'drop over' : 'drop'}>
        {opened || group ? <h2>Open another recording</h2> : <h1>Look at a recording</h1>}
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
          {!opened && !group && (
            <>
              No recording yet? <Link href="/study/?pid=demo">Try the example study</Link>.
            </>
          )}
        </p>
        <p className="examples">
          Or look at an example:{' '}
          <button
            type="button"
            onClick={() => {
              openExample('reading');
            }}
          >
            one person
          </button>{' '}
          or{' '}
          <button
            type="button"
            onClick={() => {
              openExample('pair-1');
            }}
          >
            two people at once
          </button>
          .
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
                events={[{ id: 'task', label: 'Events in the task', markers }]}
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
            <Colab />
          </section>
        </>
      )}
    </>
  );
}

/** Everyone in a group, on one timeline. */
function GroupDetails(props: GroupOpened): ReactNode {
  const { id, manifest, members, left, durationMs, by, gaps, events } = props;
  const view = useView(Math.max(1, durationMs));
  const [lanes, setLanes] = useState(props.lanes);
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    top.current?.focus();
  }, []);
  const [first] = members;
  const who = members
    .map((m) => (m.role ? `${m.participantId} (${m.role})` : m.participantId))
    .join(', ');

  return (
    <>
      <h1 ref={top} tabIndex={-1}>
        Group {id}
      </h1>
      <dl className="facts">
        {[
          ['Study', manifest.study.id],
          ['Members', who],
          ...(left.length ? [['Left the study', left.join(', ')]] : []),
          ['Recorded', first ? when(first.recording) : ''],
          ['Length', duration(durationMs)],
        ].map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section className="panel">
        <h2>Timeline</h2>
        <p>
          {by === 'time-server'
            ? 'Lined up by the clock of the server the data went to: to within about a millisecond.'
            : 'Lined up by each computer’s own clock, which can be tens of milliseconds off, or more. With timeServer in the study, members line up to within about a millisecond.'}{' '}
          Time starts when the first member started.
        </p>
        <Timeline
          view={view}
          lanes={lanes}
          gaps={gaps}
          events={events}
          remove={(lane) => {
            setLanes(lanes.filter((l) => l !== lane));
          }}
        />
        <p className="quiet">
          With a mouse, drag across the timeline to zoom in. Scroll sideways to move. To look at one
          member’s recording, choose it above.
        </p>
      </section>
      <section className="panel">
        <h2>Analyse it in Python</h2>
        <Code>{groupPython(props)}</Code>
        <Colab />
      </section>
    </>
  );
}

/** A start for the analysis of a group. */
function groupPython({ id, members, events }: GroupOpened): string {
  const quote = JSON.stringify;
  const sources = members.map((m) => m.recording.source);
  // Members saved side by side in one folder: open the folder.
  const parents = new Set(
    sources.map((s) => (s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : null)),
  );
  const [folder] = parents;
  const where =
    parents.size === 1 && folder
      ? `${quote(folder)}, group=${quote(id)}`
      : `[${sources.map((s) => quote(s)).join(', ')}]`;
  const has = (stream: string) =>
    members.some((m) =>
      m.recording.manifest.streams.some((s) => s.name === stream && s.stats.count),
    );
  const stream = ['face.headpose', 'pointer.move'].find(has);
  const marker = events.flatMap((e) => e.markers).at(-1)?.name;
  return [
    'from mmstudykit import load_group',
    '',
    `group = load_group(${where})`,
    'group.clock  # how well the members line up',
    stream && `group.align(${quote(stream)}, rate_hz=10)  # everyone on one grid`,
    stream &&
      marker &&
      `group.epochs(${quote(marker)}, (-3000, 3000), ${quote(stream)})  # everyone, around each one`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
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

function Colab(): ReactNode {
  return (
    <p className="quiet">
      No Python on this computer? <a href={COLAB}>Open the notebook in Colab</a>, and give it the
      zip files there.
    </p>
  );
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
