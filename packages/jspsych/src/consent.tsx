import type { ConsentOptions, Strings, StudyProps } from '@mmstudykit/react';
import type { JsPsych, JsPsychPlugin, TrialType } from 'jspsych';

import { StudyExtension } from './extension.js';
import { BOOL, FUNCTION, HTML, OBJECT, STRING } from './parameters.js';
import { VERSION } from './version.js';

const info = {
  name: 'mmstudykit-consent',
  version: VERSION,
  parameters: {
    /** Your study's name, shown above the consent form and during the study. */
    title: { type: STRING, default: undefined },
    /** Your session, as for `createSession()`: `(participantId) => ({ studyId, … })`. */
    config: { type: FUNCTION, default: undefined },
    /** Version label of your consent text, such as the ethics approval reference. */
    text_version: { type: STRING, default: undefined },
    /** Your ethics-approved information. */
    information: { type: HTML, default: undefined },
    /** Things to confirm one by one, such as "I am 18 or older". */
    statements: { type: STRING, array: true, default: [] as string[] },
    /** Sensors without which taking part makes no sense, such as `['face']`. */
    required: { type: STRING, array: true, default: [] as string[] },
    /** Whom to ask, shown where participants might need help. */
    contact: { type: STRING, default: null },
    /**
     * The participant's pseudonymous ID. By default it comes from the address (`?pid=…` or
     * `?PROLIFIC_PID=…`), and otherwise participants are asked for their code.
     */
    participant_id: { type: STRING, default: null },
    /** Check the camera picture before the task, if a camera is used. */
    camera_check: { type: BOOL, default: true },
    /** What participants read, such as `fi`: Finnish and English are built in. */
    language: { type: STRING, default: null },
    /** Reword or translate what participants see. */
    strings: { type: OBJECT, default: {} },
    /** Translate or reword what each sensor records. */
    describe_sensor: { type: FUNCTION, default: null },
  },
  data: {
    /** The sensors this participant agreed to. */
    granted: { type: STRING, array: true },
  },
} as const;

type Info = typeof info;

/** The parameters after jsPsych has filled in the defaults. */
interface Given {
  title: string;
  config: StudyProps['config'];
  text_version: string;
  information: string;
  statements: string[];
  required: string[];
  contact: string | null;
  participant_id: string | null;
  camera_check: boolean;
  language: string | null;
  strings: Partial<Strings>;
  describe_sensor: ConsentOptions['describeSensor'] | null;
}

/**
 * Consent and everything else before the task: what each sensor records, the camera permission
 * and check, and coming back after a reload. The trial ends when recording has started. If someone
 * doesn't want to take part, the experiment doesn't go on.
 */
export class ConsentTrial implements JsPsychPlugin<Info> {
  static readonly info = info;
  readonly #jsPsych: JsPsych;

  constructor(jsPsych: JsPsych) {
    this.#jsPsych = jsPsych;
  }

  async trial(
    _display: HTMLElement,
    trial: TrialType<Info>,
    onLoad?: () => void,
  ): Promise<{ granted: string[] }> {
    const extension = this.#jsPsych.extensions[StudyExtension.info.name];
    if (!(extension instanceof StudyExtension)) {
      throw new Error(
        'ConsentTrial needs StudyExtension: initJsPsych({ extensions: [{ type: StudyExtension }] })',
      );
    }
    const given = trial as unknown as Given;
    const started = extension.begin({
      title: given.title,
      config: given.config,
      consent: {
        textVersion: given.text_version,
        information: <div dangerouslySetInnerHTML={{ __html: given.information }} />,
        statements: given.statements,
        required: given.required,
        ...(given.describe_sensor && { describeSensor: given.describe_sensor }),
      },
      cameraCheck: given.camera_check,
      strings: given.strings,
      ...(given.language && { language: given.language }),
      ...(given.contact && { contact: given.contact }),
      ...(given.participant_id && { participantId: given.participant_id }),
    });
    onLoad?.();
    const { consentRecord } = await started;
    return {
      granted: Object.entries(consentRecord?.decisions ?? {})
        .filter(([, decision]) => decision === 'granted')
        .map(([sensor]) => sensor),
    };
  }

  /** `jsPsych.simulate()` skips consent, and therefore records nothing. */
  simulate(_trial: TrialType<Info>, _mode: unknown, _options: unknown, onLoad?: () => void): void {
    onLoad?.();
    this.#jsPsych.finishTrial({ granted: [] });
  }
}
