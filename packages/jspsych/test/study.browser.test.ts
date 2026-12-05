/** A jsPsych experiment from consent to saving, with jsPsych itself and real key presses. */
import { createSession, MemoryStore } from '@mmstudykit/core';
import type { SessionConfig } from '@mmstudykit/core';
import htmlKeyboardResponse from '@jspsych/plugin-html-keyboard-response';
import axe from 'axe-core';
import { initJsPsych, ParameterType } from 'jspsych';
import 'jspsych/css/jspsych.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import { recordingSink, sleep } from '../../core/test/browser.js';
import '../dist/mmstudykit.css';
import { ConsentTrial, StudyExtension } from '../src/index.js';
import * as parameters from '../src/parameters.js';

type Data = Record<string, unknown>;

let participant = 0;

/** A new participant and page element each time, so no test sees another one's session. */
function start(
  config: Partial<SessionConfig> = {},
  trials: ReturnType<typeof trial>[] = [],
  options: Data = {},
) {
  const display = document.createElement('div');
  display.style.height = '100vh';
  document.body.append(display);
  const finished = vi.fn<(data: { values: () => Data[] }) => void>();
  const jsPsych = initJsPsych({
    display_element: display,
    extensions: [{ type: StudyExtension }],
    on_finish: finished,
  });
  const consent = {
    type: ConsentTrial,
    title: 'Arrows',
    text_version: 'v1',
    information: '<p>Press the key that <b>matches</b>.</p>',
    participant_id: `J${++participant}`,
    config: (participantId: string) => ({
      studyId: 'jspsych-test',
      participantId,
      sensors: [],
      storage: new MemoryStore(),
      ...config,
    }),
    ...options,
  };
  const run = jsPsych.run({
    extensions: [{ type: StudyExtension }],
    timeline: [consent, ...trials],
  });
  return { jsPsych, finished, run, display };
}

const trial = (stimulus: string, more: Data = {}) => ({
  type: htmlKeyboardResponse,
  stimulus: `<p>${stimulus}</p>`,
  choices: ['f', 'j'],
  ...more,
});

const heading = (name: string) => page.getByRole('heading', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = (content: string) => page.getByText(content, { exact: true });

afterEach(() => {
  document.body.replaceChildren();
});

describe('a jsPsych experiment', () => {
  it('asks for consent, marks every trial, and is saved before on_finish', async () => {
    const { sink, result } = recordingSink();
    const { finished, run, jsPsych } = start({ sinks: [sink] }, [
      trial('left', {
        data: { condition: 'same' },
        on_finish: (data: Data) => {
          data.correct = data.response === 'f';
        },
      }),
      trial('unrecorded', { record_data: false }),
      trial('right', { data: { condition: 'different' } }),
    ]);

    await expect.element(heading('Arrows')).toHaveFocus();
    await expect.element(text('matches')).toBeVisible();
    const { violations } = await axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(violations.map((v) => v.id)).toEqual([]);
    await button('Agree and continue').click();

    await expect.element(text('left')).toBeVisible();
    await sleep(50);
    await userEvent.keyboard('f');
    await expect.element(text('unrecorded')).toBeVisible();
    await userEvent.keyboard('f');
    await expect.element(text('right')).toBeVisible();
    await sleep(50);
    await userEvent.keyboard('j');
    await run;

    await expect.element(heading('Thank you for taking part')).toBeVisible();
    expect(finished).toHaveBeenCalledOnce();
    const { manifest, streams } = await result;
    const marked = (streams['task.markers'] ?? []).filter((m) => m.name === 'trial');
    expect(marked.map((m) => (m.data as Data).stimulus)).toEqual(['<p>left</p>', '<p>right</p>']);
    expect(marked[0]).toMatchObject({
      source: 'jspsych',
      data: { condition: 'same', response: 'f', correct: true, trial_index: 1, mmsk_paused: false },
    });

    const [, first] = jsPsych.data.get().values() as Data[];
    expect(first).toMatchObject({ mmsk_session_id: manifest.session.id, condition: 'same' });
    const time = (key: string) => first?.[`mmsk_t_${key}`] as number;
    expect(marked[0]?.t).toBe(time('onset'));
    expect(time('start')).toBeLessThanOrEqual(time('onset'));
    // Both measure from the moment the trial appeared to the key press.
    expect(Math.abs(time('end') - time('onset') - (first?.rt as number))).toBeLessThan(60);
  });

  it('holds the timeline during a pause, and keeps its keys apart from the trial', async () => {
    const { display, jsPsych } = start({}, [
      trial('one'),
      trial('two'),
      trial('three', { trial_duration: 1500 }),
      trial('four'),
    ]);
    await button('Agree and continue').click();
    await expect.element(text('one')).toBeVisible();

    await button('Pause').click();
    await expect.element(heading('Paused')).toBeVisible();
    await userEvent.keyboard('f');
    await sleep(100);
    expect(display.textContent).toContain('one');
    await button('Continue').click();
    await expect.element(heading('Paused')).not.toBeInTheDocument();
    await userEvent.keyboard('f');
    await expect.element(text('two')).toBeVisible();

    // Escape gives the focus back to the Pause button, where a space would pause again.
    await button('Pause').click();
    await userEvent.keyboard('{Escape}');
    await expect.element(heading('Paused')).not.toBeInTheDocument();
    await sleep(50);
    await userEvent.keyboard('j');
    await expect.element(text('three')).toBeVisible();
    const data = jsPsych.data.get().values() as Data[];
    expect(data.slice(1).map((d) => [d.response, d.mmsk_paused])).toEqual([
      ['f', true],
      ['j', true],
    ]);

    // A trial that runs out of time during a pause is over, but the next one waits.
    await button('Pause').click();
    await sleep(1700);
    expect(display.textContent).not.toContain('four');
    await button('Continue').click();
    await expect.element(text('four')).toBeVisible();
  });

  it('also holds the timeline while someone decides whether to leave', async () => {
    const { display } = start({}, [trial('one', { trial_duration: 1500 }), trial('two')]);
    await button('Agree and continue').click();
    await expect.element(text('one')).toBeVisible();
    await button('Leave study').click();
    await sleep(1700);
    expect(display.textContent).not.toContain('two');
    await button('Stay in the study').click();
    await expect.element(text('two')).toBeVisible();
    await expect.element(text('Recording')).toBeVisible();
  });

  it('stops for good when someone leaves, without calling on_finish', async () => {
    const onWithdraw = vi.fn(() => Promise.resolve());
    const { finished, jsPsych, display } = start(
      { sinks: [{ name: 'server', onWithdraw }] },
      // Ends by itself while the participant is leaving.
      [trial('one', { trial_duration: 400 }), trial('two')],
    );
    await button('Agree and continue').click();
    await expect.element(text('one')).toBeVisible();
    await button('Leave study').click();
    await button('Delete my data and leave').click();
    await expect.element(heading('You left the study')).toBeVisible();
    await sleep(600);
    expect(onWithdraw).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
    expect(jsPsych.data.get().count()).toBe(0);
    expect(display.textContent).not.toMatch(/one|two/);
  });

  it('does not go on without consent', async () => {
    const { display } = start({}, [trial('one')]);
    await button('Don’t take part').click();
    await expect.element(heading('No problem')).toBeVisible();
    expect(display.textContent).not.toContain('one');
  });

  it('speaks the participants’ language', async () => {
    const { display } = start({}, [trial('one')], { language: 'fi' });
    await expect.element(button('Hyväksy ja jatka')).toBeVisible();
    await button('En osallistu').click();
    await expect.element(heading('Selvä')).toBeVisible();
    expect(display.textContent).not.toContain('one');
  });

  it('marks trials in a session of your own', async () => {
    const { sink, result } = recordingSink();
    const session = await createSession({
      studyId: 'own',
      participantId: 'P1',
      storage: 'memory',
      sinks: [sink],
    });
    await session.consent({ textVersion: 'v1', granted: [] });
    await session.start();
    const display = document.createElement('div');
    document.body.append(display);
    const jsPsych = initJsPsych({
      display_element: display,
      extensions: [{ type: StudyExtension, params: { session } }],
      on_finish: () => session.end(),
    });
    await jsPsych.run([
      trial('x', { trial_duration: 80, extensions: [{ type: StudyExtension }] }),
      trial('not marked', { trial_duration: 20 }),
    ]);
    const { streams } = await result;
    expect(streams['task.markers']).toHaveLength(1);
  });

  it('can be simulated', async () => {
    const jsPsych = initJsPsych({ extensions: [{ type: StudyExtension }] });
    await jsPsych.simulate([
      { type: ConsentTrial, title: 'T', text_version: 'v1', information: '', config: () => ({}) },
      trial('one', { extensions: [{ type: StudyExtension }] }),
    ]);
    expect(jsPsych.data.get().count()).toBe(2);
  });

  it('explains a missing extension', async () => {
    const display = document.createElement('div');
    document.body.append(display);
    const jsPsych = initJsPsych({ display_element: display });
    const consent = { type: ConsentTrial, title: 'T', text_version: 'v', information: '' };
    await expect(jsPsych.run([{ ...consent, config: () => ({}) }])).rejects.toThrow(
      'ConsentTrial needs StudyExtension',
    );
  });

  it('uses the same parameter types as jsPsych', () => {
    expect({ ...parameters }).toEqual({
      BOOL: ParameterType.BOOL,
      STRING: ParameterType.STRING,
      FLOAT: ParameterType.FLOAT,
      FUNCTION: ParameterType.FUNCTION,
      HTML: ParameterType.HTML_STRING,
      OBJECT: ParameterType.OBJECT,
    });
  });
});
