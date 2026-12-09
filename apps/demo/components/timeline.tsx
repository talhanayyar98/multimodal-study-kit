'use client';
import { SensorIcon } from '@mmstudykit/react';
import { memo, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

import type { Gap } from '../lib/check';
import { barPath, barStep, clock, HEIGHT, linePath, roundStep, WIDTH } from '../lib/draw';
import type { Lane } from '../lib/draw';
import { valueAt } from '../lib/open';
import type { Marker } from '../lib/open';

/** The part of the recording that's visible, and the moment whose values are shown. */
export interface View {
  durationMs: number;
  start: number;
  span: number;
  moment: number;
  /** Where it was last told to go. Scrolling moves on from there. */
  target: { start: number; span: number };
  /** Zooms to this part. */
  show: (from: number, to: number) => void;
  scrollTo: (start: number) => void;
  pick: (moment: number) => void;
}

/** A browser can't scroll further than this many times the width of the page. */
const MAX_ZOOM = 5000;
const MIN_SPAN_MS = 200;

const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

export function useView(durationMs: number): View {
  const [target, setTarget] = useState({ start: 0, span: durationMs });
  const [start, setStart] = useState(0);
  const [moment, setMoment] = useState(0);
  return {
    target,
    durationMs,
    start,
    span: target.span,
    moment,
    show: (from, to) => {
      const shortest = Math.min(durationMs, Math.max(MIN_SPAN_MS, durationMs / MAX_ZOOM));
      const span = clamp(to - from, shortest, durationMs);
      const next = clamp((from + to - span) / 2, 0, durationMs - span);
      setTarget({ start: next, span });
      setStart(next);
      setMoment((m) => clamp(m, next, next + span));
    },
    scrollTo: setStart,
    pick: setMoment,
  };
}

/** A row of task events. In a group, there's one per member. */
export interface Events {
  id: string;
  label: string;
  markers: Marker[];
  member?: string;
}

interface TimelineProps {
  view: View;
  lanes: Lane[];
  gaps: Gap[];
  events: Events[];
  remove: (lane: Lane) => void;
}

export function Timeline({ view, lanes, gaps, events, remove }: TimelineProps): ReactNode {
  const { start, span, moment, durationMs, target } = view;
  const scroller = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);

  // Scrolling moves the view. Zooming or turning a tablet changes how far there is to scroll.
  const at = useRef({ start: 0, width: 0 });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    at.current.start = target.start;
    const scroll = () => {
      at.current.width = el.scrollWidth;
      el.scrollLeft = (at.current.start / durationMs) * el.scrollWidth;
    };
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [target, durationMs]);

  const zoom = (factor: number) => {
    const next = span * factor;
    // The moment stays where it is on the screen.
    const from = moment - ((moment - start) / span) * next;
    view.show(from, from + next);
  };
  const timeAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return start + clamp((event.clientX - box.left) / box.width, 0, 1) * span;
  };
  const pointer = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const t = timeAt(event);
      view.pick(t);
      // Fingers scroll. A mouse or pen can also select a part to zoom to.
      if (event.pointerType === 'touch' || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragged(t);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      view.pick(timeAt(event));
    },
    onPointerUp: () => {
      if (dragged !== null && Math.abs(moment - dragged) > span / 100)
        view.show(Math.min(dragged, moment), Math.max(dragged, moment));
      setDragged(null);
    },
    onPointerCancel: () => {
      setDragged(null);
    },
  };

  const left = (t: number) => `${((t - start) / span) * 100}%`;
  const over = (
    <>
      {dragged !== null && (
        <i
          className="selection"
          style={{
            left: left(Math.min(dragged, moment)),
            width: `${(Math.abs(moment - dragged) / span) * 100}%`,
          }}
        />
      )}
      <i className="cursor" style={{ left: left(moment) }} />
    </>
  );
  const marker = events
    .flatMap((e) =>
      e.markers.map((m) => ({ ...m, name: e.member ? `${e.member}’s ${m.name}` : m.name })),
    )
    .filter((m) => m.t <= moment)
    .reduce<Marker | undefined>((last, m) => (!last || m.t >= last.t ? m : last), undefined);
  const during = [
    ...new Set(
      gaps
        .filter((g) => g.start <= moment && moment < g.end)
        .map((g) => (g.member ? `${g.member}: ${g.what}` : g.what)),
    ),
  ];
  const tick = roundStep(span / 6);
  const ticks = Array.from(
    { length: Math.floor((start + span) / tick) - Math.ceil(start / tick) + 1 },
    (_, i) => (Math.ceil(start / tick) + i) * tick,
  );
  const everything = span >= durationMs;

  return (
    <figure className="timeline">
      <div className="toolbar">
        <figcaption>
          <strong>{clock(moment, span)}</strong>{' '}
          {[...during, marker && `after ${marker.name}`].filter(Boolean).join(', ')}
        </figcaption>
        <button
          type="button"
          onClick={() => {
            zoom(1 / 3);
          }}
        >
          Zoom in
        </button>
        <button
          type="button"
          aria-disabled={everything}
          onClick={() => {
            zoom(3);
          }}
        >
          Zoom out
        </button>
        <button
          type="button"
          aria-disabled={everything}
          onClick={() => {
            view.show(0, durationMs);
          }}
        >
          Show everything
        </button>
      </div>
      <div
        className="scroller"
        ref={scroller}
        tabIndex={0}
        role="group"
        aria-label="Timeline"
        onScroll={(event) => {
          const el = event.currentTarget;
          // The size just changed: the browser moved, not the person.
          if (el.scrollWidth !== at.current.width) return;
          const next = clamp((el.scrollLeft / el.scrollWidth) * durationMs, 0, durationMs - span);
          at.current.start = next;
          view.scrollTo(next);
        }}
      >
        <div style={{ width: `${(durationMs / span) * 100}%` }}>
          <div className="window">
            {events
              .filter((e) => e.markers.length > 0)
              .map((e) => (
                <div className="lane" key={e.id}>
                  <SensorIcon sensorId="task" />
                  <strong>{e.label}</strong>
                  <span>{e.markers.length.toLocaleString('en')}</span>
                  <div className="plot events" {...pointer}>
                    <Bands gaps={gaps} start={start} span={span} member={e.member} />
                    <Markers markers={e.markers} start={start} span={span} />
                    {over}
                  </div>
                </div>
              ))}
            {lanes.map((lane) => (
              <div className="lane" key={lane.id} data-sensor={lane.sensor}>
                <SensorIcon sensorId={lane.sensor} />
                <strong>{lane.label}</strong>
                <span>{valueAt(lane, moment, span)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${lane.label}`}
                  onClick={() => {
                    remove(lane);
                  }}
                >
                  ×
                </button>
                <div className="plot" {...pointer}>
                  <Bands
                    gaps={gaps}
                    start={start}
                    span={span}
                    sensor={lane.sensor}
                    member={lane.member}
                  />
                  <Plot lane={lane} start={start} span={span} />
                  {over}
                </div>
              </div>
            ))}
            <div className="ticks" aria-hidden="true">
              {ticks.map((t) => (
                <span key={t} style={{ left: left(t) }}>
                  {clock(t, tick < 1000 ? span : Infinity)}
                </span>
              ))}
            </div>
            <input
              className="scrub"
              type="range"
              aria-label="Moment"
              min={start}
              max={start + span}
              step={span / 200}
              value={moment}
              aria-valuetext={clock(moment, span)}
              onChange={(event) => {
                view.pick(Number(event.target.value));
              }}
            />
          </div>
        </div>
      </div>
    </figure>
  );
}

interface Part {
  start: number;
  span: number;
}

const Plot = memo(function Plot({ lane, start, span }: Part & { lane: Lane }) {
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {lane.values ? (
        <path className="line" d={linePath(lane, start, start + span)} />
      ) : (
        <path d={barPath(lane.times, start, start + span, barStep(span))} />
      )}
    </svg>
  );
});

const Bands = memo(function Bands({
  gaps,
  start,
  span,
  sensor,
  member,
}: Part & { gaps: Gap[]; sensor?: string | undefined; member?: string | undefined }) {
  return gaps
    .filter(
      (g) =>
        g.end > start &&
        g.start < start + span &&
        (!g.sensor || g.sensor === sensor) &&
        g.member === member,
    )
    .map((g, i) => {
      const from = Math.max(start, g.start);
      return (
        <i
          key={i}
          className="gap"
          style={{
            left: `${((from - start) / span) * 100}%`,
            width: `${((Math.min(start + span, g.end) - from) / span) * 100}%`,
          }}
        />
      );
    });
});

const Markers = memo(function Markers({ markers, start, span }: Part & { markers: Marker[] }) {
  const visible = markers.filter((m) => m.t >= start && m.t <= start + span);
  const at = (t: number) => ((t - start) / span) * WIDTH;
  return (
    <>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        <path
          className="line"
          d={visible.map((m) => `M${at(m.t).toFixed(1)} 0V${HEIGHT}`).join('')}
        />
      </svg>
      {visible.map((m, i) => {
        // Only where there's room for the name before the next line.
        const room = at(visible[i + 1]?.t ?? start + span) - at(m.t);
        return (
          room > 100 && (
            <span
              key={i}
              style={{ left: `${at(m.t) / (WIDTH / 100)}%`, width: `${room / (WIDTH / 100)}%` }}
            >
              {m.name}
            </span>
          )
        );
      })}
    </>
  );
});
