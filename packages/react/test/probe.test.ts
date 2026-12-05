import { describe, expect, it } from 'vitest';

import { checkProbes, ProbeScheduler } from '../src/probe.js';
import type { Probe, ProbeSchedule } from '../src/probe.js';

const item = { id: 'frustrated', label: 'Frustrated' };

function probe(id: string, schedule?: ProbeSchedule): Probe {
  return { id, title: 'How do you feel?', items: [item], ...(schedule && { schedule }) };
}

/** Advance in small steps, as the host does, and collect what was asked when. */
function run(scheduler: ProbeScheduler, ms: number, sinceInput: (time: number) => number) {
  const asked: [number, string][] = [];
  for (let time = 0; time < ms; time += 100) {
    scheduler.advance(100);
    const id = scheduler.next(sinceInput(time + 100));
    if (id) {
      asked.push([time + 100, id]);
      scheduler.shown(id, true);
    }
  }
  return asked;
}

describe('ProbeScheduler', () => {
  it('asks at every interval of task time', () => {
    const s = new ProbeScheduler([probe('feelings', { every: 1000, quiet: 0 })]);
    expect(run(s, 3500, () => Infinity)).toEqual([
      [1000, 'feelings'],
      [2000, 'feelings'],
      [3000, 'feelings'],
    ]);
  });

  it('starts after `first`, and stops at the limit', () => {
    const s = new ProbeScheduler([
      probe('feelings', { every: 1000, first: 200, limit: 2, quiet: 0 }),
    ]);
    expect(run(s, 5000, () => Infinity)).toEqual([
      [200, 'feelings'],
      [1200, 'feelings'],
    ]);
  });

  it('varies the intervals by the jitter', () => {
    const draws = [0, 1, 0.5];
    const s = new ProbeScheduler(
      [probe('feelings', { every: 1000, jitter: 300, quiet: 0 })],
      () => draws.shift() ?? 0.5,
    );
    // 1000 − 300, then + 1000 + 300, then + 1000.
    expect(run(s, 3500, () => Infinity).map(([t]) => t)).toEqual([700, 2000, 3000]);
  });

  it('waits until the participant stops typing, but not forever', () => {
    const s = new ProbeScheduler([probe('feelings', { every: 1000, quiet: 2000, maxWait: 5000 })]);
    // Typing until 2500 ms, then quiet: asked once 2 s have passed without a key.
    expect(run(s, 4600, (time) => (time <= 2500 ? 0 : time - 2500))).toEqual([[4500, 'feelings']]);

    const busy = new ProbeScheduler([probe('feelings', { every: 1000, maxWait: 5000 })]);
    // Typing all the time: asked when the wait runs out.
    expect(run(busy, 6500, () => 0)).toEqual([[6000, 'feelings']]);
  });

  it('restarts a probe’s countdown when it was asked by hand, without using up the limit', () => {
    const s = new ProbeScheduler([probe('feelings', { every: 1000, limit: 1, quiet: 0 })]);
    s.advance(800);
    s.shown('feelings', false);
    s.advance(900);
    expect(s.next(Infinity)).toBeNull();
    s.advance(100);
    expect(s.next(Infinity)).toBe('feelings');
  });

  it('keeps probes on their own schedules', () => {
    const s = new ProbeScheduler([
      probe('feelings', { every: 1000, quiet: 0 }),
      probe('wandering', { every: 2500, quiet: 0 }),
      probe('manual'),
    ]);
    expect(run(s, 5100, () => Infinity)).toEqual([
      [1000, 'feelings'],
      [2000, 'feelings'],
      [2500, 'wandering'],
      [3000, 'feelings'],
      [4000, 'feelings'],
      [5000, 'feelings'],
      // Due at the same time: one at a time.
      [5100, 'wandering'],
    ]);
    expect(new ProbeScheduler([probe('manual')]).active).toBe(false);
  });
});

describe('checkProbes', () => {
  it('accepts scales, labelled scales and choices', () => {
    expect(() => {
      checkProbes([
        {
          id: 'feelings',
          title: 'How do you feel?',
          items: [
            { id: 'bored', label: 'Bored', points: 7, low: 'Not at all', high: 'Very' },
            { id: 'valence', label: 'Mood', start: -2, labels: ['−2', '−1', '0', '+1', '+2'] },
            {
              type: 'choice',
              id: 'focus',
              label: 'Where was your mind?',
              options: [
                { value: 'task', label: 'On the task' },
                { value: 'elsewhere', label: 'Elsewhere' },
              ],
            },
          ],
          schedule: { every: 60_000, jitter: 15_000 },
        },
      ]);
    }).not.toThrow();
  });

  it.each([
    [{ id: 'Feelings' }, /snake_case/],
    [{ items: [] }, /at least one item/],
    [{ items: [{ id: 'rt', label: 'x' }] }, /reserved/],
    [{ items: [item, item] }, /two items share/],
    [{ items: [{ id: 'x', label: 'x', points: 12 }] }, /2 to 11/],
    [{ items: [{ id: 'x', label: 'x', points: 3, labels: ['a', 'b'] }] }, /one label per point/],
    [
      { items: [{ type: 'choice', id: 'x', label: 'x', options: [{ value: 'a', label: 'A' }] }] },
      /two options/,
    ],
    [{ timeout: 0 }, /timeout/],
    [{ schedule: { every: 0 } }, /every/],
    [{ schedule: { every: 1000, jitter: 1000 } }, /jitter/],
    [{ schedule: { every: 1000, limit: 1.5 } }, /limit/],
  ])('rejects %j', (change, message) => {
    expect(() => {
      checkProbes([{ ...probe('feelings'), ...change } as Probe]);
    }).toThrow(message);
  });

  it('rejects two probes with one id', () => {
    expect(() => {
      checkProbes([probe('a'), probe('a')]);
    }).toThrow(/share this id/);
  });
});
