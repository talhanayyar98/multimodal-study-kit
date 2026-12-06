import { checkPayload } from '@mmstudykit/core';
import type { Session, SessionMs } from '@mmstudykit/core';
import { Screen, Study, stringsFor, useStudySession } from '@mmstudykit/react';
import type { Strings, StudyProps, StudySession } from '@mmstudykit/react';
import type { JsPsych, JsPsychExtension } from 'jspsych';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

import { FLOAT, STRING, BOOL } from './parameters.js';
import { VERSION } from './version.js';

/** The settings of `initJsPsych()` that this extension listens to. */
interface Settings {
  on_data_update: (data: Record<string, unknown>) => void;
  on_finish: (data: unknown) => unknown;
}

interface Trial {
  start: SessionMs;
  onset: SessionMs | null;
  paused: boolean;
}

/**
 * Connects jsPsych to a recording session.
 *
 * - Every trial becomes one marker named `trial`, at the moment it appeared, with everything
 *   jsPsych recorded about it. jsPsych's own data gets the same times as `mmsk_t_…`.
 * - Pausing holds the timeline, and leaving the study stops it for good.
 * - When the timeline ends, the session is saved first. Then your `on_finish` runs.
 *
 * Add it to `initJsPsych({ extensions })` and to the timeline whose trials you want marked.
 */
export class StudyExtension implements JsPsychExtension {
  static readonly info = {
    name: 'mmstudykit',
    version: VERSION,
    data: {
      /** The session this trial belongs to. */
      mmsk_session_id: { type: STRING },
      /** When the trial started, in ms on the session's clock. */
      mmsk_t_start: { type: FLOAT },
      /** The frame in which the trial appeared. Missing if it ended before that. */
      mmsk_t_onset: { type: FLOAT },
      mmsk_t_end: { type: FLOAT },
      /** The participant paused during this trial, so its reaction time means nothing. */
      mmsk_paused: { type: BOOL },
    },
  };

  readonly #jsPsych: JsPsych;
  #session: Session | null = null;
  /** The running study, if `ConsentTrial` started it. */
  #study: StudySession | null = null;
  #trial: Trial | null = null;
  #ended = false;
  #markSaved!: () => void;
  readonly #saved = new Promise<void>((resolve) => {
    this.#markSaved = resolve;
  });

  constructor(jsPsych: JsPsych) {
    this.#jsPsych = jsPsych;
  }

  /** @param params Your own `session`, if you don't use `ConsentTrial`. You start and end it. */
  initialize(params: { session?: Session } = {}): Promise<void> {
    if (params.session) this.#follow(params.session);
    // Called when a trial's data is complete, including what its own `on_finish` added.
    const settings = this.#jsPsych.getInitSettings() as Settings;
    const { on_data_update, on_finish } = settings;
    settings.on_data_update = (data) => {
      this.#markTrial(data);
      on_data_update(data);
    };
    settings.on_finish = async (data) => {
      await this.#save();
      return on_finish(data);
    };
    return Promise.resolve();
  }

  on_start(): void {
    this.#trial = this.#recording
      ? { start: this.#recording.now(), onset: null, paused: false }
      : null;
  }

  on_load(): void {
    const trial = this.#trial;
    if (!trial) return;
    void this.#recording?.nextFrame().then((t) => {
      trial.onset = t;
    });
  }

  on_finish(): Record<string, unknown> {
    const trial = this.#trial;
    const session = this.#recording;
    this.#trial = null;
    if (!trial || !session) return {};
    return {
      mmsk_session_id: session.id,
      mmsk_t_start: short(trial.start),
      mmsk_t_onset: trial.onset === null ? null : short(trial.onset),
      mmsk_t_end: short(session.now()),
      mmsk_paused: trial.paused,
    };
  }

  /**
   * Show the study's screens, from consent to the camera check, until the task can begin. They
   * stay above the experiment, so participants can always pause and leave.
   */
  begin(props: Omit<StudyProps, 'children' | 'finished'>): Promise<Session> {
    if (this.#session) return Promise.resolve(this.#session);
    const screens = document.createElement('div');
    screens.className = 'mmsk-jspsych';
    this.#jsPsych.getDisplayContainerElement().prepend(screens);
    this.#keepKeysApart(screens);
    return new Promise((resolve) => {
      createRoot(screens).render(
        <Study
          {...props}
          finished={
            <Saved
              strings={{ ...stringsFor(props.language), ...props.strings }}
              onShown={() => {
                this.#markSaved();
                // They had finished before, and only reloaded before everything was sent.
                if (!this.#study) this.#jsPsych.abortExperiment();
              }}
            />
          }
        >
          <Task
            onStart={(study) => {
              this.#study = study;
              this.#follow(study.session);
              resolve(study.session);
            }}
            onStop={() => {
              if (!this.#ended) this.#stop();
            }}
          />
        </Study>,
      );
    });
  }

  get #recording(): Session | null {
    const state = this.#session?.state;
    return state === 'running' || state === 'paused' ? this.#session : null;
  }

  #follow(session: Session): void {
    this.#session = session;
    session.on('state', (state) => {
      if (state === 'paused') {
        if (this.#trial) this.#trial.paused = true;
        this.#jsPsych.pauseExperiment();
      } else if (state === 'running') this.#jsPsych.resumeExperiment();
    });
  }

  /**
   * jsPsych listens for keys on the whole page. Keys pressed in the study's own buttons and
   * dialogs are no responses, and after using them, the next key press has to reach the trial.
   */
  #keepKeysApart(screens: HTMLElement): void {
    const stop = (event: Event) => {
      event.stopPropagation();
    };
    screens.addEventListener('keydown', stop);
    screens.addEventListener('keyup', stop);
    const back = () => {
      setTimeout(() => {
        if (this.#study && !screens.querySelector('dialog'))
          this.#jsPsych.getDisplayContainerElement().focus();
      });
    };
    screens.addEventListener('click', back);
    screens.addEventListener('cancel', back, { capture: true }); // Escape closes a dialog.
  }

  #markTrial(data: Record<string, unknown>): void {
    const session = this.#recording;
    if (!session || data.mmsk_session_id !== session.id) return;
    const t = (data.mmsk_t_onset ?? data.mmsk_t_start) as SessionMs;
    session.mark('trial', trialData(data), { t, source: 'jspsych' });
  }

  async #save(): Promise<void> {
    this.#ended = true;
    if (!this.#study) return;
    this.#study.finish();
    await this.#saved;
  }

  /**
   * The participant left the study. jsPsych's own way to end an experiment would still call
   * `on_finish`, which may save the data that was just deleted. So the timeline never continues.
   */
  #stop(): void {
    const { pluginAPI, data } = this.#jsPsych;
    this.#jsPsych.pauseExperiment();
    pluginAPI.cancelAllKeyboardResponses();
    pluginAPI.clearAllTimeouts();
    this.#jsPsych.getDisplayElement().replaceChildren();
    data.reset();
  }
}

/** Cut to microseconds. Never rounded up, because that would be in the future. */
const short = (t: SessionMs) => Math.floor(t * 1000) / 1000;

const NOT_DATA = new Set([
  'mmsk_session_id',
  'extension_type',
  'extension_version',
  'plugin_version',
]);
const warned = new Set<string>();

/**
 * What jsPsych recorded about a trial, as far as it fits into a marker. Small values go first, so
 * that one long value, such as a stimulus written in HTML, can't push out the response.
 */
export function trialData(data: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(data)
    .filter(([key, value]) => !NOT_DATA.has(key) && value !== undefined)
    .map(([key, value]) => ({ key, value, ok: checkPayload(value, Infinity) === null }));
  const size = (value: unknown) => JSON.stringify(value).length;
  const kept = new Set<string>();
  let marker: Record<string, unknown> = {};
  for (const { key, value } of entries
    .filter((e) => e.ok)
    .sort((a, b) => size(a.value) - size(b.value))) {
    const more = { ...marker, [key]: value };
    if (checkPayload(more) !== null) break;
    marker = more;
    kept.add(key);
  }
  for (const { key } of entries) {
    if (kept.has(key) || warned.has(key)) continue;
    warned.add(key);
    console.warn(`[mmstudykit] "${key}" is too big for a marker. It’s only in jsPsych’s own data.`);
  }
  // In jsPsych's order, which is easier to read.
  return Object.fromEntries(entries.filter((e) => kept.has(e.key)).map((e) => [e.key, e.value]));
}

function Task(props: { onStart: (study: StudySession) => void; onStop: () => void }): ReactNode {
  const study = useStudySession();
  useEffect(() => {
    props.onStart(study);
    return props.onStop;
    // Once: the actions of `study` never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function Saved(props: { strings: Strings; onShown: () => void }): ReactNode {
  useEffect(() => {
    props.onShown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Screen title={props.strings.finishedTitle}>
      <p>{props.strings.finishedText}</p>
    </Screen>
  );
}
