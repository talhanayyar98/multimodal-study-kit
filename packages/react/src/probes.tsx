'use client';
import type { SessionMs } from '@mmstudykit/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { useStudyContext } from './context.js';
import { checkProbes, ProbeScheduler, scalePoints } from './probe.js';
import type { Probe, ProbeItem, ProbeResult } from './probe.js';
import { Button } from './ui.js';

export interface AskOptions {
  /** Why you asked, such as `tests_failed`. Recorded as `reason`. */
  reason?: string;
}

/** What `useProbes()` gives your task. */
export interface ProbeControls {
  /**
   * Show a probe now, or as soon as the one on screen is answered. Resolves with what was
   * recorded, or null if the study ended first. Restarts the probe's own schedule, if it has one.
   */
  readonly ask: (id: string, options?: AskOptions) => Promise<ProbeResult | null>;
  /** The id of the probe on screen, or null. */
  readonly open: string | null;
}

export interface ProbesProps {
  probes: readonly Probe[];
  children: ReactNode;
}

interface Request {
  readonly key: number;
  readonly probe: Probe;
  readonly trigger: 'schedule' | 'ask';
  readonly reason: string | null;
  readonly resolve: (result: ProbeResult | null) => void;
}

/** How often scheduled probes are checked, and timeouts counted. */
const TICK_MS = 200;

const Context = createContext<ProbeControls | null>(null);

/**
 * Short self-reports during the task, each recorded as a `probe` marker at the moment it
 * appeared, with the answers. `<Study probes={…}>` includes this; use it yourself inside
 * `<StudySessionProvider>`.
 */
export function Probes({ probes, children }: ProbesProps): ReactNode {
  const { study } = useStudyContext();
  const { session } = study;
  // Probes written inline are a new array on every render: only a real change starts over.
  const signature = JSON.stringify(probes);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => probes, [signature]);
  const byId = useMemo(() => {
    checkProbes(stable);
    return new Map(stable.map((p) => [p.id, p]));
  }, [stable]);
  const [queue, setQueue] = useState<readonly Request[]>([]);
  /** The request whose dialog has appeared. It stays up through a pause. */
  const [shown, setShown] = useState<number | null>(null);
  const scheduler = useRef<ProbeScheduler | null>(null);
  /** A probe is on screen or waiting: scheduled ones wait, and task time doesn't count. */
  const busy = useRef(false);
  const pending = useRef<readonly Request[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    busy.current = queue.length > 0;
    pending.current = queue;
  }, [queue]);

  // Nobody can answer what's still waiting once the task is gone.
  useEffect(
    () => () => {
      for (const request of pending.current) request.resolve(null);
    },
    [],
  );

  const enqueue = useCallback(
    (probe: Probe, trigger: Request['trigger'], reason: string | null) =>
      new Promise<ProbeResult | null>((resolve) => {
        busy.current = true;
        const key = ++counter.current;
        setQueue((before) => [...before, { key, probe, trigger, reason, resolve }]);
      }),
    [],
  );

  const ask = useCallback(
    (id: string, options: AskOptions = {}): Promise<ProbeResult | null> => {
      const probe = byId.get(id);
      if (!probe) {
        const have = [...byId.keys()].join(', ') || 'none';
        return Promise.reject(new TypeError(`ask("${id}"): no probe has this id (have: ${have})`));
      }
      const { reason } = options;
      if (reason !== undefined && (typeof reason !== 'string' || reason.length > 128))
        return Promise.reject(new TypeError('ask(): reason must be at most 128 characters'));
      if (session.state !== 'running' && session.state !== 'paused') return Promise.resolve(null);
      return enqueue(probe, 'ask', reason ?? null);
    },
    [byId, session, enqueue],
  );

  // Scheduled probes: counted in time spent recording, with the page in view and nothing asked.
  useEffect(() => {
    const plan = new ProbeScheduler(stable);
    scheduler.current = plan;
    if (!plan.active) return;
    let last = performance.now();
    let input = last;
    const onInput = () => {
      input = performance.now();
    };
    addEventListener('keydown', onInput, true);
    addEventListener('pointerdown', onInput, true);
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = now - last;
      last = now;
      if (session.state !== 'running' || document.visibilityState !== 'visible' || busy.current)
        return;
      plan.advance(passed);
      const id = plan.next(now - input);
      const probe = id === null ? undefined : byId.get(id);
      if (probe) void enqueue(probe, 'schedule', null);
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      removeEventListener('keydown', onInput, true);
      removeEventListener('pointerdown', onInput, true);
    };
  }, [stable, byId, session, enqueue]);

  const current = queue[0];
  // A new probe waits while the study is paused; one already up stays up.
  const visible = current && (shown === current.key || study.state === 'running') ? current : null;
  const controls = useMemo<ProbeControls>(
    () => ({ ask, open: visible?.probe.id ?? null }),
    [ask, visible],
  );

  return (
    <Context.Provider value={controls}>
      {children}
      {visible && (
        <ProbeDialog
          key={visible.key}
          request={visible}
          onShown={() => {
            scheduler.current?.shown(visible.probe.id, visible.trigger === 'schedule');
            setShown(visible.key);
          }}
          onDone={(result) => {
            setQueue((before) => before.filter((r) => r !== visible));
            visible.resolve(result);
          }}
        />
      )}
    </Context.Provider>
  );
}

/** Ask probes from your task: `const { ask } = useProbes(); await ask('feelings')`. */
export function useProbes(): ProbeControls {
  const value = useContext(Context);
  if (!value) throw new Error('Put this component inside <Study> or <Probes>.');
  return value;
}

type Answers = Readonly<Record<string, number | string>>;

function ProbeDialog(props: {
  request: Request;
  onShown: () => void;
  onDone: (result: ProbeResult | null) => void;
}): ReactNode {
  const { request } = props;
  const { probe } = request;
  const { study, strings } = useStudyContext();
  const { session } = study;
  const skippable = probe.skippable ?? true;
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const appeared = useRef<Promise<SessionMs> | null>(null);
  const paused = useRef(false);
  const done = useRef(false);
  const chosen = useRef<Answers>({});
  const [answers, setAnswers] = useState<Answers>({});
  const [missing, setMissing] = useState<string | null>(null);

  const finish = (outcome: ProbeResult['outcome']) => {
    if (done.current) return;
    done.current = true;
    const recording = () => session.state === 'running' || session.state === 'paused';
    const at = recording() ? session.now() : null;
    const given = chosen.current;
    void (appeared.current ?? Promise.resolve(null)).then((t) => {
      if (at === null || t === null || !recording()) {
        props.onDone(null);
        return;
      }
      const values = Object.fromEntries(
        probe.items.map((item) => [
          item.id,
          outcome === 'skipped' ? null : (given[item.id] ?? null),
        ]),
      );
      const rt = Math.round(Math.max(0, at - t) * 1000) / 1000;
      const data = {
        probe: probe.id,
        trigger: request.trigger,
        reason: request.reason,
        outcome,
        rt,
        paused: paused.current,
        ...values,
      };
      session.mark('probe', data, { t, source: 'frame' });
      props.onDone({ probe: probe.id, outcome, answers: values, t, rt, paused: paused.current });
    });
  };

  // Show it, mark the frame it appeared in, and give focus back to the task afterwards.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    if (!appeared.current) {
      appeared.current = session.nextFrame();
      props.onShown();
    }
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
    // Once per probe; React's strict mode runs this twice, which only shows it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      session.on('state', (state) => {
        if (state === 'paused') paused.current = true;
      }),
    [session],
  );

  // A timeout counts task time only: a pause doesn't use it up.
  useEffect(() => {
    if (probe.timeout === undefined) return;
    let left = probe.timeout;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (session.state === 'running') left -= now - last;
      last = now;
      if (left <= 0) finish('timeout');
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = (id: string, value: number | string) => {
    chosen.current = { ...chosen.current, [id]: value };
    setAnswers(chosen.current);
    setMissing(null);
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const given = probe.items.filter((item) => item.id in chosen.current).length;
    const enough = probe.requireAll ? given === probe.items.length : given > 0;
    if (enough) {
      finish('answered');
      return;
    }
    setMissing(probe.requireAll ? strings.probeAnswerAll : strings.probeAnswerOne);
    const form = event.currentTarget;
    requestAnimationFrame(() => {
      form.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
    });
  };

  return (
    <dialog
      ref={ref}
      className="mmsk mmsk-dialog mmsk-probe"
      aria-labelledby={title}
      onCancel={(event) => {
        // Escape skips, where skipping is allowed; the dialog closes when the probe is gone.
        event.preventDefault();
        if (skippable) finish('skipped');
      }}
    >
      <form noValidate onSubmit={submit}>
        <h2 id={title}>{probe.title}</h2>
        {probe.text && <p className="mmsk-probe-text">{probe.text}</p>}
        {probe.items.map((item) => (
          <Item
            key={item.id}
            item={item}
            value={answers[item.id]}
            invalid={missing !== null && !(item.id in answers)}
            onChange={(value) => {
              choose(item.id, value);
            }}
          />
        ))}
        {missing && (
          <p className="mmsk-error" role="alert">
            {missing}
          </p>
        )}
        <div className="mmsk-actions">
          <Button kind="primary" submit>
            {strings.probeDone}
          </Button>
          {skippable && (
            <Button
              onClick={() => {
                finish('skipped');
              }}
            >
              {strings.probeSkip}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}

function Item(props: {
  item: ProbeItem;
  value: number | string | undefined;
  invalid: boolean;
  onChange: (value: number | string) => void;
}): ReactNode {
  const { item, value, invalid, onChange } = props;
  const id = useId();
  const choices =
    item.type === 'choice'
      ? item.options.map((o) => ({ value: o.value, label: o.label, text: null }))
      : Array.from({ length: scalePoints(item) }, (_, i) => {
          const v = (item.start ?? 1) + i;
          return { value: v, label: String(v), text: item.labels?.[i] ?? null };
        });
  const ends = item.type !== 'choice' && !item.labels && (item.low ?? item.high) !== undefined;
  const describedBy = (i: number) => {
    if (!ends) return undefined;
    if (i === 0 && item.low) return `${id}-low`;
    if (i === choices.length - 1 && item.high) return `${id}-high`;
    return undefined;
  };
  return (
    <fieldset className="mmsk-group mmsk-probe-item">
      <legend>{item.label}</legend>
      <div className={item.type === 'choice' ? 'mmsk-options' : 'mmsk-scale'}>
        {choices.map((c, i) => (
          <label key={c.value} className="mmsk-point">
            <input
              type="radio"
              name={id}
              checked={value === c.value}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy(i)}
              onChange={() => {
                onChange(c.value);
              }}
            />
            <span className="mmsk-point-value">{c.label}</span>
            {c.text && <span className="mmsk-point-text">{c.text}</span>}
          </label>
        ))}
      </div>
      {ends && (
        <div className="mmsk-scale-ends">
          <span id={`${id}-low`}>{item.low}</span>
          <span id={`${id}-high`}>{item.high}</span>
        </div>
      )}
    </fieldset>
  );
}
