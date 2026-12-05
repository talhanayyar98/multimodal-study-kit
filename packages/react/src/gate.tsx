'use client';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { browserName } from './advice.js';
import { ConsentForm } from './consent.js';
import type { ConsentOptions } from './consent.js';
import { useCameraPreview, useStudyContext } from './context.js';
import type { CameraProblem } from './strings.js';
import { Button, Screen } from './ui.js';

export interface ConsentGateProps extends ConsentOptions {
  /** Shown above the consent form. */
  title: string;
  /** Replace what participants see after finishing, e.g. with a link back to Prolific. */
  finished?: ReactNode;
  declined?: ReactNode;
  withdrawn?: ReactNode;
  /** Your study. Mounted once recording has started, unmounted when the participant is done. */
  children: ReactNode;
}

/**
 * Everything around your study: consent, starting the sensors, fixing a blocked camera, coming
 * back after a reload, saving, and leaving.
 */
export function ConsentGate(props: ConsentGateProps): ReactNode {
  const { study, strings } = useStudyContext();
  const { finished, declined, withdrawn, children, ...consent } = props;
  // Keyed by phase, so every step moves focus to its own title.
  switch (study.phase) {
    case 'consent':
      return <ConsentForm {...consent} />;
    case 'declined':
      return (
        declined ?? (
          <Screen
            key="declined"
            icon="done"
            title={strings.declinedTitle}
            actions={<Button onClick={study.reconsider}>{strings.reconsider}</Button>}
          >
            <p>{strings.declinedText}</p>
          </Screen>
        )
      );
    case 'returning':
      return (
        <Screen
          key="returning"
          icon="back"
          title={strings.returningTitle}
          actions={
            <>
              <Button kind="primary" onClick={() => void study.start()}>
                {strings.continue}
              </Button>
              <Button onClick={study.withdraw}>{strings.leaveConfirm}</Button>
            </>
          }
        >
          <p>{strings.returningText}</p>
        </Screen>
      );
    case 'starting':
      return <Starting />;
    case 'problem':
      return <Problem required={consent.required ?? []} />;
    case 'running':
      return children;
    case 'saving':
      return (
        <Screen key="saving" busy title={strings.savingTitle}>
          <p>{strings.savingText}</p>
        </Screen>
      );
    case 'unsaved':
      return <Unsaved />;
    case 'finished':
      return (
        finished ?? (
          <Screen key="finished" icon="done" title={strings.finishedTitle}>
            <p>{strings.finishedText}</p>
          </Screen>
        )
      );
    case 'withdrawing':
      return <Screen key="withdrawing" busy title={strings.deletingTitle} />;
    case 'withdrawn':
      if (study.session.withdrawalPending) {
        return (
          <Screen
            key="undeleted"
            icon="problem"
            help
            title={strings.undeletedTitle}
            actions={
              <Button kind="primary" onClick={study.withdraw}>
                {strings.tryAgain}
              </Button>
            }
          >
            <p>{strings.undeletedText}</p>
          </Screen>
        );
      }
      return (
        withdrawn ?? (
          <Screen key="withdrawn" icon="done" title={strings.withdrawnTitle}>
            <p>{strings.withdrawnText}</p>
          </Screen>
        )
      );
    case 'superseded':
      return (
        <Screen key="superseded" icon="window" title={strings.supersededTitle}>
          <p>{strings.supersededText}</p>
        </Screen>
      );
  }
}

/** Sensors are starting: tell people which question their browser is asking, and why it takes a while. */
function Starting(): ReactNode {
  const { study, strings } = useStudyContext();
  const preview = useCameraPreview();
  const camera = study.sensors.some((s) => s.hasPreview && s.status === 'starting');
  const asking = camera && !preview;
  const slow = useAfter(5000, asking);
  if (!camera) {
    return (
      <Screen key="starting" busy title={strings.startingTitle}>
        <p>{strings.startingText}</p>
      </Screen>
    );
  }
  if (preview) {
    return (
      <Screen key="loading" busy title={strings.cameraLoadingTitle}>
        <p>{strings.cameraLoadingText}</p>
      </Screen>
    );
  }
  return (
    <Screen
      key="prompt"
      icon="face"
      title={strings.cameraPromptTitle}
      actions={<Button onClick={study.withdraw}>{strings.decline}</Button>}
    >
      <p>{strings.cameraPromptText}</p>
      <p role="status">{slow && strings.cameraPromptHidden}</p>
    </Screen>
  );
}

/** True once `active` has been true for `ms`. */
function useAfter(ms: number, active: boolean): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      setPassed(true);
    }, ms);
    return () => {
      clearTimeout(timer);
      setPassed(false);
    };
  }, [ms, active]);
  return passed;
}

/** A sensor they agreed to couldn't start: say what to do, and let them go on without it. */
function Problem({ required }: { required: readonly string[] }): ReactNode {
  const { study, strings } = useStudyContext();
  const sensor = study.sensors.find((s) => s.status === 'failed' || s.status === 'starting');
  if (!sensor) return <Starting />;
  return (
    <Screen
      key={`problem-${sensor.errorCode ?? ''}`}
      icon="problem"
      help
      title={strings.problemTitle(sensor.title)}
      actions={
        <>
          <RetryButton sensorId={sensor.id} />
          {required.includes(sensor.id) ? (
            <Button onClick={study.withdraw}>{strings.decline}</Button>
          ) : (
            <Button onClick={study.continueAnyway}>{strings.continueWithout}</Button>
          )}
        </>
      }
    >
      <SensorHelp sensorId={sensor.id} />
    </Screen>
  );
}

export function RetryButton({
  sensorId,
  onWorking,
}: {
  sensorId: string;
  onWorking?: () => void;
}): ReactNode {
  const { study, strings } = useStudyContext();
  const [trying, setTrying] = useState(false);
  return (
    <Button
      kind="primary"
      disabled={trying}
      onClick={() => {
        setTrying(true);
        void study.retrySensor(sensorId).then(() => {
          setTrying(false);
          const now = study.session.sensors.find((s) => s.id === sensorId);
          if (now?.status === 'running') onWorking?.();
        });
      }}
    >
      {strings.tryAgain}
    </Button>
  );
}

/** What to do about a sensor that doesn't work, for this problem in this browser. */
export function SensorHelp({ sensorId }: { sensorId: string }): ReactNode {
  const { study, strings } = useStudyContext();
  const sensor = study.sensors.find((s) => s.id === sensorId);
  const code = sensor?.errorCode ?? 'other';
  const text = strings.problemText[code in strings.problemText ? (code as CameraProblem) : 'other'];
  const steps =
    code === 'permission-denied'
      ? strings.unblock[browserName(navigator.userAgent, navigator.maxTouchPoints)]
      : code === 'permission-denied-system'
        ? strings.unblockSystem
        : [];
  return (
    <>
      <p>{text}</p>
      {steps.length > 0 && (
        <ol>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
    </>
  );
}

function Unsaved(): ReactNode {
  const { study, strings } = useStudyContext();
  const [saved, setSaved] = useState(false);
  return (
    <Screen
      key="unsaved"
      icon="problem"
      help
      title={strings.unsavedTitle}
      actions={
        <>
          <Button kind="primary" onClick={study.retryDelivery}>
            {strings.tryAgain}
          </Button>
          <Button
            onClick={() => {
              void study.saveFile().then(() => {
                setSaved(true);
              });
            }}
          >
            {strings.saveFile}
          </Button>
        </>
      }
    >
      <p>{strings.unsavedText}</p>
      <p role="status">{saved && strings.saveFileDone}</p>
    </Screen>
  );
}
