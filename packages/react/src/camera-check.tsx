'use client';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cameraAdvice } from './advice.js';
import { useCameraPreview, useSensorQuality, useStudyContext } from './context.js';
import { Button, Screen } from './ui.js';

/** The participant's own camera picture, mirrored like a mirror. Nothing leaves the page. */
export function CameraPreview({ sensorId }: { sensorId?: string }): ReactNode {
  const stream = useCameraPreview(sensorId);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      // A removed video holds on to camera pictures until it's garbage-collected. In Chromium, the
      // face sensor then got none for up to two seconds.
      element.srcObject = null;
    };
  }, [stream]);
  return (
    <video ref={video} className="mmsk-preview" autoPlay muted playsInline aria-hidden="true" />
  );
}

export interface CameraCheckProps {
  /** Which camera sensor to check. Default: the first one that's running. */
  sensorId?: string;
  /** Share of camera frames that must show the face. Default 0.9. */
  minFacePresentRatio?: number;
  /** Let people continue if they can't get it right. Recorded as a marker. Default true. */
  allowSkip?: boolean;
  onPass?: () => void;
  /** What comes after the check. */
  children?: ReactNode;
}

/** Seconds in a row (the sensor reports once per second) before the check passes. */
const GOOD_REPORTS = 2;

/**
 * Shows participants their camera picture and the one thing to improve: light, distance, position.
 * Skipped if no camera is running, or after a reload. Adds the marker `camera_check` with the result.
 */
export function CameraCheck(props: CameraCheckProps): ReactNode {
  const { study } = useStudyContext();
  const camera = study.sensors.find(
    (s) => s.hasPreview && s.status === 'running' && s.id === (props.sensorId ?? s.id),
  );
  const [done, setDone] = useState(study.session.resumed);
  if (done || !camera) return props.children;
  return (
    <Check
      {...props}
      sensorId={camera.id}
      onDone={() => {
        setDone(true);
        props.onPass?.();
      }}
    />
  );
}

function Check(props: CameraCheckProps & { sensorId: string; onDone: () => void }): ReactNode {
  const { study, strings } = useStudyContext();
  const quality = useSensorQuality(props.sensorId);
  const advice = cameraAdvice(quality, props.minFacePresentRatio ?? 0.9);
  const good = useGoodReports(quality, advice === 'good');
  const passed = good >= GOOD_REPORTS;
  const finish = () => {
    const number = (key: string) => (typeof quality?.[key] === 'number' ? quality[key] : null);
    study.mark('camera_check', {
      passed,
      face_present_ratio: number('face_present_ratio'),
      brightness: number('brightness'),
      effective_fps: number('effective_fps'),
    });
    props.onDone();
  };
  return (
    <Screen
      title={strings.checkTitle}
      actions={
        passed ? (
          <Button kind="primary" onClick={finish}>
            {strings.continue}
          </Button>
        ) : (
          props.allowSkip !== false && <Button onClick={finish}>{strings.checkSkip}</Button>
        )
      }
    >
      <div className="mmsk-camera" data-good={passed || advice === 'good'}>
        <CameraPreview sensorId={props.sensorId} />
      </div>
      <p className="mmsk-advice" role="status">
        {strings.checkAdvice[passed ? 'good' : advice]}
      </p>
      <p className="mmsk-note">{strings.checkPrivacy}</p>
    </Screen>
  );
}

/** How many reports in a row were good. Once enough were, it stays: no flickering buttons. */
function useGoodReports(report: unknown, good: boolean): number {
  const [state, setState] = useState<{ report: unknown; count: number }>({
    report: null,
    count: 0,
  });
  if (state.report !== report) {
    const count = good ? state.count + 1 : state.count >= GOOD_REPORTS ? state.count : 0;
    setState({ report, count });
    return count;
  }
  return state.count;
}
