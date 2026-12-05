'use client';
import { createSession, isValidId } from '@mmstudykit/core';
import type { Session, SessionConfig } from '@mmstudykit/core';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { CameraCheck } from './camera-check.js';
import type { ConsentOptions } from './consent.js';
import { StudySessionProvider } from './context.js';
import { StudyBar } from './controls.js';
import { stringsFor } from './finnish.js';
import { ConsentGate } from './gate.js';
import { Icon } from './icons.js';
import type { Probe } from './probe.js';
import { Probes } from './probes.js';
import type { Strings } from './strings.js';

export interface StudyProps {
  title: string;
  /** Your session, exactly as for `createSession()`. Called in the browser, once per participant. */
  config: (participantId: string) => SessionConfig;
  consent: ConsentOptions;
  /**
   * The participant's pseudonymous ID. Without it, the ID comes from the address (`?pid=…`, or
   * `?PROLIFIC_PID=…`), and if it isn't there either, participants are asked for their code.
   */
  participantId?: string;
  /** Address parameters that may hold the ID. Default `['pid', 'PROLIFIC_PID']`. */
  participantParams?: readonly string[];
  /** Whom to ask, e.g. an email address. Shown where participants might need help. */
  contact?: string;
  /** Check the camera picture before the study starts. Default true, if a camera is used. */
  cameraCheck?: boolean;
  /**
   * Self-reports during the task, such as "How do you feel right now?": on a schedule, or when
   * your task calls `useProbes().ask(id)`.
   */
  probes?: readonly Probe[];
  /**
   * The language participants read, such as `fi`. Finnish and English are built in, for these
   * screens and for what the built-in sensors record. Your own texts are up to you.
   */
  language?: string;
  /** Reword or translate anything participants see. */
  strings?: Partial<Strings>;
  finished?: ReactNode;
  declined?: ReactNode;
  withdrawn?: ReactNode;
  /** Your study. Call `finish()` from `useStudySession()` when the participant is done. */
  children: ReactNode;
}

const DEFAULT_PARAMS = ['pid', 'PROLIFIC_PID'];
const NO_PROBES: readonly Probe[] = [];

/**
 * A complete study page around your task: consent, camera check, pausing, coming back after a
 * reload, saving and leaving. Works with server rendering and static export.
 */
export function Study(props: StudyProps): ReactNode {
  const { participantParams = DEFAULT_PARAMS } = props;
  const [found, setFound] = useState<string | null>(null);

  useEffect(() => {
    // Not while rendering: a server doesn't know the address, and Next.js only updates it after
    // the new page has rendered.
    const params = new URLSearchParams(location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFound(participantParams.map((name) => params.get(name)).find((id) => id) ?? '');
    // Only on arrival: an app changing its address later doesn't change who's taking part.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const strings = { ...stringsFor(props.language), ...props.strings };
  const id = props.participantId ?? found;
  if (id === null) return <Loading text={strings.loading} />;
  if (!isValidId(id))
    return <ParticipantCode strings={strings} contact={props.contact} onCode={setFound} />;
  return <Run key={id} {...props} participantId={id} />;
}

function Loading({ text }: { text: string }): ReactNode {
  return (
    <section className="mmsk mmsk-screen mmsk-loading" aria-busy="true">
      <span className="mmsk-spinner" />
      <p>{text}</p>
    </section>
  );
}

function ParticipantCode(props: {
  strings: Strings;
  contact: string | undefined;
  onCode: (id: string) => void;
}): ReactNode {
  const { strings, contact } = props;
  const [invalid, setInvalid] = useState(false);
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get('code');
    const id = typeof code === 'string' ? code.trim() : '';
    if (isValidId(id)) props.onCode(id);
    else {
      setInvalid(true);
      event.currentTarget.querySelector('input')?.focus();
    }
  };
  return (
    <section className="mmsk mmsk-screen">
      <h1>{strings.codeTitle}</h1>
      <p>{strings.codeText}</p>
      <form noValidate onSubmit={submit}>
        <label className="mmsk-field">
          {strings.codeLabel}
          <input
            name="code"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'mmsk-code-error' : undefined}
          />
        </label>
        {invalid && (
          <p className="mmsk-error" id="mmsk-code-error">
            {strings.codeInvalid}
          </p>
        )}
        <div className="mmsk-actions">
          <button type="submit" className="mmsk-button mmsk-button-primary">
            {strings.continue}
          </button>
        </div>
      </form>
      {contact && <p className="mmsk-contact">{strings.contact(contact, null)}</p>}
    </section>
  );
}

function Run(props: StudyProps & { participantId: string }): ReactNode {
  const { config, participantId, title, strings, contact, language } = props;
  const [session, setSession] = useState<Session | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const creating = useRef<Promise<Session> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    // React's strict mode runs effects twice; there must still be only one session.
    creating.current ??= Promise.resolve().then(() => {
      const options = config(participantId);
      // The session describes its sensors in the participants' language, unless it has its own.
      return createSession(language && !options.language ? { ...options, language } : options);
    });
    const { current } = creating;
    current.then(setSession, (error: unknown) => {
      console.error('[mmstudykit] the session could not be created', error);
      setFailure(error instanceof Error ? error.message : String(error));
    });
    return () => {
      mounted.current = false;
      // The app moved on without finishing: turn the camera off. The data is kept, and the
      // session continues when <Study> is shown again in this tab.
      setTimeout(() => {
        if (mounted.current) return;
        void current.then(
          (s) => {
            if (s.state === 'running') s.pause();
          },
          () => undefined,
        );
      });
    };
    // One session per participant, whatever the app re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantId]);

  const text = { ...stringsFor(language), ...strings };
  if (failure !== null) {
    return (
      <section className="mmsk mmsk-screen" role="alert">
        <span className="mmsk-symbol" data-icon="problem">
          <Icon name="problem" />
        </span>
        <h1>{text.errorTitle}</h1>
        <p>{text.errorText}</p>
        <p className="mmsk-note">{failure}</p>
        {contact && <p className="mmsk-contact">{text.contact(contact, null)}</p>}
      </section>
    );
  }
  if (!session) return <Loading text={text.loading} />;
  const task = <Probes probes={props.probes ?? NO_PROBES}>{props.children}</Probes>;
  return (
    <StudySessionProvider
      session={session}
      {...(strings ? { strings } : {})}
      {...(contact ? { contact } : {})}
      {...(language ? { language } : {})}
    >
      <ConsentGate
        {...props.consent}
        title={title}
        finished={props.finished}
        declined={props.declined}
        withdrawn={props.withdrawn}
      >
        <StudyBar title={title} />
        {props.cameraCheck === false ? task : <CameraCheck>{task}</CameraCheck>}
      </ConsentGate>
    </StudySessionProvider>
  );
}
