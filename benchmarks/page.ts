/** What run.mjs measures, in the page. Where possible, it's read from what was recorded. */
import type { Sensor, SessionManifest } from '@mmstudykit/core';
import { createSession } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { page } from '@mmstudykit/sensors/page';
import { pointer } from '@mmstudykit/sensors/pointer';

import { recordingSink, sleep } from '../packages/core/test/browser.js';
import type { Rows } from '../packages/core/test/browser.js';

/** A session that has started. `end()` returns everything it recorded. */
async function start(sensors: Sensor[] = []) {
  const { sink, result } = recordingSink();
  const session = await createSession({
    studyId: 'benchmarks',
    participantId: 'bench',
    sensors,
    sinks: [sink],
    resume: false,
  });
  await session.consent({ textVersion: 'b1', granted: sensors.map((s) => s.id) });
  const { failed } = await session.start();
  if (failed.length) throw new Error(JSON.stringify(failed));
  return {
    session,
    end: async () => {
      await session.end();
      return result;
    },
  };
}

/** A 640×480 camera at 30 fps, without a face in it. */
function camera() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  let light = 50;
  const draw = () => {
    ctx.fillStyle = `hsl(0 0% ${light}%)`;
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#888'; // Moves, because a still canvas gives no new frames.
    ctx.fillRect((performance.now() / 10) % 600, 10, 20, 20);
  };
  draw();
  const timer = setInterval(draw, 1000 / 30);
  return {
    stream: canvas.captureStream(30),
    /** Films something this bright from now on. */
    film(percent: number) {
      light = percent;
      draw();
    },
    stop() {
      clearInterval(timer);
    },
  };
}

function summary(values: number[]) {
  const v = [...values].sort((a, b) => a - b);
  const at = (q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))] ?? null;
  return { n: v.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

/** Recorded times, as `performance.now()` values. */
function perfTimes(manifest: SessionManifest, rows: Rows): number[] {
  const segment = manifest.clock.segments[0];
  if (!segment) throw new Error('no clock segment');
  return rows.map((r) => Number(r.t) - segment.t + segment.perfNow);
}

const bench = {
  isolated: () => crossOriginIsolated,

  /** The smallest step of `performance.now()`, in ms. */
  timer(): number {
    let smallest = Infinity;
    const end = performance.now() + 300;
    for (let last = performance.now(); last < end;) {
      const now = performance.now();
      if (now > last) smallest = Math.min(smallest, now - last);
      last = now;
    }
    return smallest;
  },

  /** µs per `mark()` with data. In batches, because timers are too coarse for one call. */
  async mark() {
    const { session, end } = await start();
    const costs: number[] = [];
    for (let batch = 0; batch < 100; batch++) {
      const before = performance.now();
      for (let i = 0; i < 200; i++) session.mark('answer', { item: i, choice: 'B' });
      costs.push(((performance.now() - before) / 200) * 1000);
      await sleep(5);
    }
    await end();
    return summary(costs);
  },

  /** ms between sending an event and the time recorded for it. */
  async events() {
    const { end } = await start([pointer({ coalesced: false })]);
    const sent: number[] = [];
    for (let i = 0; i < 500; i++) {
      sent.push(performance.now());
      document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: i, bubbles: true }));
      if (i % 20 === 0) await sleep(5);
    }
    const { manifest, streams } = await end();
    const times = perfTimes(manifest, streams['pointer.move'] ?? []);
    return summary(times.map((t, i) => Math.abs(t - (sent[i] ?? NaN))));
  },

  /**
   * The mouse moves (see run.mjs) while the page is too busy to react. How late code that looks at
   * the clock would be, and how far what was recorded is from when the event happened. In ms.
   */
  async busy() {
    const { end } = await start([pointer({ coalesced: false })]);
    const happened: number[] = [];
    const late: number[] = [];
    const listen = (e: Event) => {
      happened.push(e.timeStamp);
      late.push(performance.now() - e.timeStamp);
    };
    addEventListener('pointermove', listen, { capture: true });
    for (let i = 0; i < 25; i++) {
      const until = performance.now() + 100;
      while (performance.now() < until);
      await sleep(20);
    }
    removeEventListener('pointermove', listen, { capture: true });
    const { manifest, streams } = await end();
    const times = perfTimes(manifest, streams['pointer.move'] ?? []);
    const off = happened.map((h) => Math.min(...times.map((t) => Math.abs(t - h))));
    return { clock: summary(late), recorded: summary(off) };
  },

  /** ms from a marker to the first camera frame that shows the same moment. */
  async alignment() {
    const cam = camera();
    const { session, end } = await start([face({ source: cam.stream, fps: 30 })]);
    await sleep(1000);
    const flips: { t: number; bright: boolean }[] = [];
    for (let i = 0; i < 60; i++) {
      const bright = i % 2 === 0;
      const marked = session.markOnNextFrame('flip');
      requestAnimationFrame(() => {
        cam.film(bright ? 90 : 10);
      });
      flips.push({ t: await marked, bright });
      await sleep(300 + Math.random() * 33); // At any moment of the camera's 33 ms.
    }
    const { streams } = await end();
    cam.stop();
    const frames = streams['face.frames'] ?? [];
    const delays = flips.flatMap(({ t, bright }) => {
      const seen = frames.find(
        (f) => Number(f.t) > t - 20 && Number(f.brightness) > 0.5 === bright,
      );
      return seen && Number(seen.t) < t + 290 ? [Number(seen.t) - t] : [];
    });
    return summary(delays);
  },

  /** How regular the face sensor is at its default rate, and how long it works on a picture. */
  async face(seconds: number) {
    const cam = camera();
    const { end } = await start([face({ source: cam.stream })]);
    await sleep(seconds * 1000);
    const { manifest, streams } = await end();
    cam.stop();
    return {
      intervalMs: manifest.streams.find((s) => s.name === 'face.frames')?.stats.intervalMs,
      inferenceMs: summary((streams['face.frames'] ?? []).map((f) => Number(f.inference_ms))),
    };
  },

  /**
   * Main-thread time that recording takes, in percent. The page works through small tasks as fast
   * as it can, in turns with and without a session with every sensor: the fewer it gets done, the
   * more recording took. Then the long frames in 5 seconds in which the page does nothing else.
   */
  async load(rounds: number) {
    const cam = camera();
    const tasks = (ms: number) =>
      new Promise<number>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        const end = performance.now() + ms;
        let n = 0;
        port1.onmessage = () => {
          const until = performance.now() + 0.2;
          while (performance.now() < until);
          n++;
          if (performance.now() < end) port2.postMessage(0);
          else resolve(n);
        };
        port2.postMessage(0);
      });
    const all = () => [face({ source: cam.stream }), pointer(), keyboard(), page()];
    const percent: number[] = [];
    for (let i = 0; i < rounds; i++) {
      const without = await tasks(3000);
      const { end } = await start(all());
      await sleep(1000);
      const during = await tasks(3000);
      await end();
      percent.push((1 - during / without) * 100);
    }
    let longFrames: number | null = null;
    if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
      const { end } = await start(all());
      await sleep(1000);
      longFrames = 0;
      const observer = new PerformanceObserver((list) => {
        longFrames = (longFrames ?? 0) + list.getEntries().length;
      });
      observer.observe({ type: 'long-animation-frame' });
      await sleep(5000);
      observer.disconnect();
      await end();
    }
    cam.stop();
    return { percent: summary(percent), longFrames };
  },
};

export type Bench = typeof bench;
Object.assign(window, { bench });
