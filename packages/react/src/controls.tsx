'use client';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { useSensorQuality, useStudyContext } from './context.js';
import { RetryButton, SensorHelp } from './gate.js';
import { Icon } from './icons.js';
import { Button, Dialog } from './ui.js';

/**
 * Says that recording is on, and offers to fix a sensor that stopped. Deliberately calm: live
 * hints ("look at the screen") during a task would change the behaviour you're measuring.
 */
export function SensorStatus(): ReactNode {
  const { study, strings } = useStudyContext();
  return (
    <div className="mmsk mmsk-status">
      <span className="mmsk-dot" data-on={study.state === 'running'} />
      <span>{study.state === 'running' ? strings.recording : strings.paused}</span>
      {study.sensors.map((s) => (
        <SensorProblem key={s.id} sensorId={s.id} />
      ))}
    </div>
  );
}

function SensorProblem({ sensorId }: { sensorId: string }): ReactNode {
  const { study, strings } = useStudyContext();
  const [open, setOpen] = useState(false);
  const quality = useSensorQuality(sensorId);
  const sensor = study.sensors.find((s) => s.id === sensorId);
  // If they chose to take part without a sensor that didn't start, don't keep bringing it up.
  const [skipped] = useState(sensor?.status === 'failed');
  // A sensor can also stop while running, e.g. when the camera is unplugged.
  const broken =
    !skipped &&
    (sensor?.status === 'failed' ||
      (sensor?.status === 'running' && typeof quality?.error === 'string'));
  if (!sensor || study.state !== 'running') return null;
  if (!open && !broken) return null;
  return (
    <>
      <span className="mmsk-problem" role="status">
        {strings.sensorStopped(sensor.title)}
      </span>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {strings.fix}
      </Button>
      {open && (
        <Dialog
          title={strings.sensorStopped(sensor.title)}
          onClose={() => {
            setOpen(false);
          }}
          actions={
            <>
              <RetryButton
                sensorId={sensorId}
                onWorking={() => {
                  setOpen(false);
                }}
              />
              <Button
                onClick={() => {
                  setOpen(false);
                }}
              >
                {strings.close}
              </Button>
            </>
          }
        >
          <SensorHelp sensorId={sensorId} />
        </Dialog>
      )}
    </>
  );
}

/**
 * Pause, continue, and leave the study. While paused, the study behind the dialog can't be used,
 * so nothing happens unrecorded.
 */
export function PauseControls(): ReactNode {
  const { study, strings } = useStudyContext();
  /** What they were doing when they asked to leave. */
  const [leaving, setLeaving] = useState<'running' | 'paused' | null>(null);
  const camera = study.sensors.some((s) => s.hasPreview && s.status === 'running');
  // The question covers the task, so nothing is recorded, and the task waits, until it's answered.
  const askToLeave = () => {
    setLeaving(study.state === 'paused' ? 'paused' : 'running');
    study.pause();
  };
  const stay = () => {
    setLeaving(null);
    if (leaving === 'running') study.resume();
  };
  return (
    <div className="mmsk mmsk-controls">
      <Button onClick={study.pause}>
        <Icon name="pause" />
        {strings.pause}
      </Button>
      <Button onClick={askToLeave}>
        <Icon name="leave" />
        {strings.leave}
      </Button>
      {study.state === 'paused' && !leaving && (
        <Dialog
          title={strings.pausedTitle}
          onClose={study.resume}
          actions={
            <>
              <Button kind="primary" onClick={study.resume}>
                {strings.continue}
              </Button>
              <Button onClick={askToLeave}>{strings.leave}</Button>
            </>
          }
        >
          <p>{strings.pausedText(camera)}</p>
        </Dialog>
      )}
      {leaving && (
        <Dialog
          title={strings.leaveTitle}
          onClose={stay}
          actions={
            <>
              <Button kind="primary" onClick={stay}>
                {strings.leaveCancel}
              </Button>
              <Button kind="danger" onClick={study.withdraw}>
                {strings.leaveConfirm}
              </Button>
            </>
          }
        >
          <p>{strings.leaveText}</p>
        </Dialog>
      )}
    </div>
  );
}

/** One line above your study: recording status, pause and leave. */
export function StudyBar({ title }: { title: string }): ReactNode {
  return (
    <header className="mmsk mmsk-bar">
      <strong>{title}</strong>
      <SensorStatus />
      <PauseControls />
    </header>
  );
}
