'use client';
import { SensorIcon } from '@mmstudykit/react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const PENS = [
  { sensor: 'face', name: 'Camera', what: 'Head turning' },
  { sensor: 'pointer', name: 'Pointer', what: 'Speed' },
  { sensor: 'keyboard', name: 'Keyboard', what: 'Keys held down' },
  { sensor: 'page', name: 'Page', what: 'Scroll position' },
] as const;

/** How fast the paper moves. */
const PX_PER_MS = 0.09;
/** Pointer speed has one bar for each. */
const BIN_MS = 70;
/** The paper stops this long after someone did something. */
const IDLE_MS = 2500;
/** Room for the times below the lanes. The stylesheet knows it, too. */
const AXIS_PX = 28;
const EXAMPLE_MS = 40_000;

/** What's on the paper. Times are positions on it: the example ends at 0, the visitor starts there. */
interface Tape {
  speeds: Map<number, number>;
  keys: { down: number; up: number | null }[];
  scroll: { t: number; y: number }[];
}

/** Someone reads, then types. The same every time. */
function example(): Tape {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tape: Tape = { speeds: new Map(), keys: [], scroll: [] };
  const typing = (t: number) => (t + EXAMPLE_MS) % 10_000 > 6800;
  for (let t = -EXAMPLE_MS; t < 0; t += 300 + random() * 900) {
    if (typing(t)) continue;
    const length = 500 + random() * 900;
    const peak = 0.35 + random() * 0.65;
    for (let u = 0; u < length && t + u < 0; u += BIN_MS)
      tape.speeds.set(
        Math.floor((t + u) / BIN_MS),
        peak * Math.sin((Math.PI * u) / length) * (0.65 + 0.35 * random()),
      );
    t += length;
  }
  for (let t = -EXAMPLE_MS; t < -300; t += 110 + random() * (random() > 0.85 ? 450 : 130))
    if (typing(t)) tape.keys.push({ down: t, up: t + 55 + random() * 60 });
  for (let t = -EXAMPLE_MS, y = 0.1; t < 0; t += 1200 + random() * 1500) {
    if (typing(t)) continue;
    y = y > 0.85 ? 0.1 : y + 0.08 + random() * 0.14;
    tape.scroll.push({ t, y });
  }
  return tape;
}

const headTurn = (t: number) =>
  Math.sin(t / 870) * 0.4 + Math.sin(t / 2300 + 1) * 0.45 + Math.sin(t / 390) * 0.12;

function draw(canvas: HTMLCanvasElement, tape: Tape, now: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { clientWidth: width, clientHeight: height } = canvas;
  const style = getComputedStyle(canvas);
  const color = (name: string) => style.getPropertyValue(`--${name}`);
  const scale = devicePixelRatio;
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  ctx.font = `14px ${style.fontFamily}`;
  ctx.lineJoin = ctx.lineCap = 'round';

  const lane = (height - AXIS_PX) / PENS.length;
  // On a phone, the names are above the lines instead of next to them.
  const name = width < 600 ? 30 : 10;
  const pen = width - 28;
  const x = (t: number) => pen - (now - t) * PX_PER_MS;
  const oldest = now - pen / PX_PER_MS;
  /** Between the top (1) and the bottom (0) of a lane. */
  const y = (row: number, value: number) => row * lane + name + (1 - value) * (lane - name - 10);

  // Every line is the same moment for all four pens.
  for (let t = Math.ceil(oldest / 1000) * 1000; t <= now; t += 1000) {
    const second = t / 1000 + EXAMPLE_MS / 1000;
    const labelled = second % 2 === 0;
    ctx.fillStyle = color('line');
    ctx.fillRect(Math.round(x(t)), 0, 1, height - AXIS_PX + (labelled ? 8 : 0));
    if (!labelled) continue;
    ctx.fillStyle = color('muted');
    const text = `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`;
    if (x(t) < pen - 24) ctx.fillText(text, x(t) + 6, height - 8);
  }
  for (let row = 1; row <= PENS.length; row++) {
    ctx.fillStyle = color('line');
    ctx.fillRect(0, Math.round(row * lane), width, 1);
  }

  // Camera. Visitors aren't filmed, so this pen has nothing to write about them.
  const end = Math.min(now, 0);
  ctx.strokeStyle = color('face');
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let t = oldest; t < end; t += 30) ctx.lineTo(x(t), y(0, 0.5 + headTurn(t) / 2));
  ctx.stroke();
  if (now > 2500) {
    ctx.fillStyle = color('muted');
    ctx.fillText('Off until someone allows it', Math.max(12, x(0) + 12), y(0, 0.5) + 5);
  }

  ctx.fillStyle = color('pointer');
  for (let bin = Math.floor(oldest / BIN_MS); bin * BIN_MS < now; bin++) {
    const speed = tape.speeds.get(bin);
    if (!speed) continue;
    const half = Math.max(2, (Math.min(1, speed) * (lane - name - 10)) / 2);
    ctx.beginPath();
    ctx.roundRect(x(bin * BIN_MS), y(1, 0.5) - half, 4, half * 2, 2);
    ctx.fill();
  }

  ctx.fillStyle = color('keyboard');
  for (const { down, up } of tape.keys) {
    if ((up ?? now) < oldest) continue;
    const held = ((up ?? now) - down) * PX_PER_MS;
    ctx.beginPath();
    ctx.roundRect(x(down), y(2, 0.85), Math.max(5, held), y(2, 0.15) - y(2, 0.85), 2.5);
    ctx.fill();
  }

  const line = new Path2D();
  tape.scroll.forEach((point, i) => {
    const next = tape.scroll[i + 1]?.t ?? now;
    if (next < oldest) return;
    line.lineTo(x(point.t), y(3, point.y));
    line.lineTo(x(next), y(3, point.y));
  });
  ctx.strokeStyle = color('page');
  ctx.stroke(line);

  // The pens, where now is.
  const heights = [now > 0 ? 0.5 : 0.5 + headTurn(now) / 2, 0.5, 0.5, tape.scroll.at(-1)?.y ?? 0];
  PENS.forEach(({ sensor }, row) => {
    ctx.beginPath();
    ctx.arc(pen, y(row, heights[row] ?? 0.5), 7, 0, 7);
    ctx.fillStyle = color(sensor);
    ctx.strokeStyle = color('paper');
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
  });
}

/** Four pens on one roll of paper. Visitors see their own movements; nothing is kept or sent. */
export function Recorder(): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const tape = example();
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const pressed = new Map<string, Tape['keys'][number]>();
    let now = 0;
    let lastFrame = 0;
    let lastInput = 0;
    let frame = 0;
    const paint = () => {
      // Without smooth movement: a step every second.
      draw(canvas, tape, calm.matches ? Math.floor(now / 1000) * 1000 : now);
    };
    const run = (time: number) => {
      now += Math.max(0, Math.min(100, time - lastFrame));
      lastFrame = time;
      paint();
      frame = time - lastInput < IDLE_MS ? requestAnimationFrame(run) : 0;
    };
    const wake = () => {
      lastInput = performance.now();
      if (frame) return;
      lastFrame = lastInput;
      frame = requestAnimationFrame(run);
    };

    let last: PointerEvent | null = null;
    const stop = new AbortController();
    const options = { signal: stop.signal, passive: true };
    addEventListener(
      'pointermove',
      (event) => {
        if (last) {
          const distance = Math.hypot(event.clientX - last.clientX, event.clientY - last.clientY);
          const speed = distance / Math.max(1, event.timeStamp - last.timeStamp);
          const bin = Math.floor(now / BIN_MS);
          // Slow movements should show, too.
          const size = Math.sqrt(speed / 4);
          tape.speeds.set(bin, Math.max(size, tape.speeds.get(bin) ?? 0));
        }
        last = event;
        wake();
      },
      options,
    );
    addEventListener(
      'keydown',
      (event) => {
        if (event.repeat) return;
        const key = { down: now, up: null };
        pressed.set(event.code, key);
        tape.keys.push(key);
        wake();
      },
      options,
    );
    addEventListener(
      'keyup',
      (event) => {
        const key = pressed.get(event.code);
        if (key) key.up = now;
        pressed.delete(event.code);
      },
      options,
    );
    addEventListener(
      'scroll',
      () => {
        const { scrollHeight } = document.documentElement;
        tape.scroll.push({ t: now, y: 1 - scrollY / Math.max(1, scrollHeight - innerHeight) });
        wake();
      },
      options,
    );
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    void document.fonts.ready.then(paint);
    return () => {
      stop.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <figure className="recorder">
      <div className="paper">
        <ul>
          {PENS.map(({ sensor, name, what }) => (
            <li key={sensor}>
              <SensorIcon sensorId={sensor} />
              <strong>{name}</strong>
              <span>{what}</span>
            </li>
          ))}
        </ul>
        <canvas ref={ref} aria-hidden="true" />
      </div>
      <figcaption>
        This is an example. Move, type or scroll, and the pens draw you instead. Nothing is kept.
      </figcaption>
    </figure>
  );
}
