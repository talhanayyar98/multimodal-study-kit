'use client';
import { downloadSink } from '@mmstudykit/core';
import type {
  ConsentInput,
  EndResult,
  SensorState,
  Session,
  SessionMs,
  SessionState,
} from '@mmstudykit/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';

import { stringsFor } from './finnish.js';
import type { Strings } from './strings.js';

/** Where the participant is. Your task is on screen during `running`. */
export type StudyPhase =
  | 'consent'
  | 'declined'
  /** Back after a reload; recording continues once they choose to. */
  | 'returning'
  | 'starting'
  /** A sensor they agreed to couldn't start. */
  | 'problem'
  | 'running'
  | 'saving'
  /** Finished, but the data couldn't be delivered. It's still on the device. */
  | 'unsaved'
  | 'finished'
  | 'withdrawing'
  | 'withdrawn'
  /** The same session continues in another window. */
  | 'superseded';

export interface StudySession {
  readonly session: Session;
  readonly phase: StudyPhase;
  readonly state: SessionState;
  readonly sensors: readonly SensorState[];
  /** What `end()` or `retryDelivery()` returned last. */
  readonly result: EndResult | null;

  /** Record a marker now. Returns its session time. */
  readonly mark: (name: string, data?: Record<string, unknown>) => SessionMs;
  /** Record a marker for the frame that shows what you just rendered. Use it in an effect. */
  readonly markOnNextFrame: (name: string, data?: Record<string, unknown>) => Promise<SessionMs>;
  readonly pause: () => void;
  readonly resume: () => void;
  /** The participant is done: stop recording and deliver the data. */
  readonly finish: () => void;

  /** Record the participant's choices and start recording. Rejects if they can't be saved. */
  readonly consent: (input: ConsentInput) => Promise<void>;
  readonly decline: () => void;
  readonly reconsider: () => void;
  /** Start recording again after a reload. */
  readonly start: () => Promise<void>;
  readonly retrySensor: (id: string) => Promise<void>;
  /** Go on although a sensor couldn't start. */
  readonly continueAnyway: () => void;
  readonly retryDelivery: () => void;
  /** Hand the data over as a file, when delivery keeps failing. */
  readonly saveFile: () => Promise<void>;
  /** Stop, and delete the data here and everywhere it was sent. Call again if that failed. */
  readonly withdraw: () => void;
}

interface StudyContext {
  study: StudySession;
  strings: Strings;
  /** What participants read, as a language tag, or null for English. */
  language: string | null;
  contact: string | null;
}

const Context = createContext<StudyContext | null>(null);

type Busy = 'starting' | 'saving' | 'withdrawing';

export interface StudySessionProviderProps {
  /** From `createSession()`. */
  session: Session;
  /**
   * The language participants read, such as `fi`. Finnish and English are built in. Default: the
   * session's `language`.
   */
  language?: string;
  /** Reword or translate anything participants see. */
  strings?: Partial<Strings>;
  /** Whom to ask, e.g. an email address. Shown where participants might need help. */
  contact?: string;
  children: ReactNode;
}

/** Gives every component below access to the session. */
export function StudySessionProvider(props: StudySessionProviderProps): ReactNode {
  const { session, contact } = props;
  const state = useSyncExternalStore(
    useCallback((changed) => session.on('state', changed), [session]),
    () => session.state,
    () => session.state,
  );
  const sensors = useSyncExternalStore(
    useCallback((changed) => session.on('sensor', changed), [session]),
    () => session.sensors,
    () => session.sensors,
  );
  const [busy, setBusy] = useState<Busy | null>(null);
  const [declined, setDeclined] = useState(false);
  /** Recording has to be continued by hand: after a reload, or if it couldn't start. */
  const [interrupted, setInterrupted] = useState(session.resumed);
  /** Once the task is on screen, a failing sensor must never take it away again. */
  const [entered, setEntered] = useState(false);
  const [result, setResult] = useState<EndResult | null>(null);

  const actions = useMemo(() => {
    const during = async (what: Busy, run: () => Promise<void>) => {
      setBusy(what);
      try {
        await run();
      } finally {
        // Withdrawing can interrupt a start: the later action owns the screen.
        setBusy((now) => (now === what ? null : now));
      }
    };
    const enterIfReady = () => {
      if (!session.sensors.some((s) => s.status === 'failed')) setEntered(true);
    };
    const start = () =>
      during('starting', async () => {
        try {
          await session.start();
          enterIfReady();
        } catch (error) {
          setInterrupted(true);
          throw error;
        }
      });
    const deliver = (how: () => Promise<EndResult>) => {
      void during('saving', async () => {
        try {
          setResult(await how());
        } catch (error) {
          console.error('[mmstudykit] delivery failed', error);
          setResult(null);
        }
      });
    };
    return {
      start,
      async consent(input: ConsentInput) {
        await session.consent(input);
        await start();
      },
      decline: () => {
        setDeclined(true);
      },
      reconsider: () => {
        setDeclined(false);
      },
      async retrySensor(id: string) {
        await session.restartSensor(id);
        enterIfReady();
      },
      continueAnyway: () => {
        setEntered(true);
      },
      mark: session.mark.bind(session),
      markOnNextFrame: session.markOnNextFrame.bind(session),
      pause: () => {
        if (session.state === 'running') session.pause();
      },
      resume: () => {
        if (session.state === 'paused') session.resume();
      },
      finish: () => {
        if (session.state === 'running' || session.state === 'paused') deliver(() => session.end());
      },
      retryDelivery: () => {
        deliver(() => session.retryDelivery());
      },
      saveFile: async () => {
        await downloadSink().onEnd?.(await session.exportBundle());
      },
      withdraw: () => {
        void during('withdrawing', async () => {
          await session.withdraw();
        });
      },
    };
  }, [session]);

  // They finished, but reloaded before everything was sent: carry on sending.
  const continued = useRef<Session | null>(null);
  useEffect(() => {
    if (session.state !== 'ended' || continued.current === session) return;
    continued.current = session;
    actions.retryDelivery();
  }, [session, actions]);

  const delivered = result?.sinks.every((s) => s.ok) ?? false;
  const phase = busy ?? phaseOf(state, { declined, interrupted, entered, delivered });

  useEffect(() => {
    if (phase !== 'unsaved') return;
    addEventListener('online', actions.retryDelivery);
    return () => {
      removeEventListener('online', actions.retryDelivery);
    };
  }, [phase, actions]);

  // Closing now would strand the data on this device, so let the browser ask first.
  const sending = phase === 'saving' || phase === 'unsaved';
  useEffect(() => {
    if (!sending) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    addEventListener('beforeunload', ask);
    return () => {
      removeEventListener('beforeunload', ask);
    };
  }, [sending]);

  const study = useMemo<StudySession>(
    () => ({ session, phase, state, sensors, result, ...actions }),
    [session, phase, state, sensors, result, actions],
  );
  const language = props.language ?? session.language;
  const strings = useMemo(
    () => ({ ...stringsFor(language), ...props.strings }),
    [language, props.strings],
  );
  const value = useMemo(
    () => ({ study, strings, language, contact: contact ?? null }),
    [study, strings, language, contact],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

function phaseOf(
  state: SessionState,
  ui: { declined: boolean; interrupted: boolean; entered: boolean; delivered: boolean },
): StudyPhase {
  switch (state) {
    case 'created':
      return ui.declined ? 'declined' : 'consent';
    case 'consented':
      return ui.interrupted ? 'returning' : 'starting';
    case 'running':
    case 'paused':
      return ui.entered ? 'running' : 'problem';
    case 'ended':
      return ui.delivered ? 'finished' : 'unsaved';
    case 'withdrawn':
    case 'superseded':
      return state;
  }
}

/** @internal */
export function useStudyContext(): StudyContext {
  const value = useContext(Context);
  if (!value) throw new Error('Put this component inside <Study> or <StudySessionProvider>.');
  return value;
}

/** The session, where the participant is, and everything you can do: `mark`, `finish`, … */
export function useStudySession(): StudySession {
  return useStudyContext().study;
}

/** Live quality of a sensor (about once per second), or null before the first report. */
export function useSensorQuality(sensorId: string): Readonly<Record<string, unknown>> | null {
  const { session } = useStudySession();
  const [latest, setLatest] = useState<{ id: string; quality: Record<string, unknown> } | null>(
    null,
  );
  useEffect(
    () =>
      session.on('quality', (q) => {
        if (q.sensorId === sensorId) setLatest({ id: sensorId, quality: q.quality });
      }),
    [session, sensorId],
  );
  return latest?.id === sensorId ? latest.quality : null;
}

/** The live picture of a camera sensor while it runs, for showing it to the participant. */
export function useCameraPreview(sensorId?: string): MediaStream | null {
  const { session } = useStudySession();
  return useSyncExternalStore(
    useCallback((changed) => {
      // The camera opens some time after the sensor starts, and reopens after a pause.
      const timer = setInterval(changed, 250);
      return () => {
        clearInterval(timer);
      };
    }, []),
    () => session.preview(sensorId),
    () => null,
  );
}
