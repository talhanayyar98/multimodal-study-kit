import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { trialData } from '../src/extension.js';
import { VERSION } from '../src/version.js';

const here = dirname(fileURLToPath(import.meta.url));

describe('jspsych package', () => {
  it('has the version of its package.json', () => {
    const { version } = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')) as {
      version: string;
    };
    expect(VERSION).toBe(version);
  });
});

describe('trialData', () => {
  it('keeps what jsPsych recorded, in its order', () => {
    const data = { condition: 'easy', rt: null, response: { Q0: 'yes' }, trial_index: 3 };
    const more = { ...data, plugin_version: '2', extension_type: ['x'], missing: undefined };
    expect(trialData(more)).toEqual(data);
    expect(Object.keys(trialData(more))).toEqual(Object.keys(data));
  });

  it('leaves out what is too big, says so once, and keeps the rest', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const recording = 'x'.repeat(5000);
    const loop: Record<string, unknown> = {};
    loop.loop = loop;
    const data = { stimulus: 'a'.repeat(3000), html: 'b'.repeat(3000), recording, loop, rt: 412 };
    expect(trialData(data)).toEqual({ stimulus: data.stimulus, rt: 412 });
    trialData(data);
    expect(warn.mock.calls.map(([text]) => /"(\w+)"/.exec(text as string)?.[1])).toEqual([
      'html',
      'recording',
      'loop',
    ]);
    warn.mockRestore();
  });
});
