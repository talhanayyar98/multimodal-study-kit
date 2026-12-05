/**
 * @mmstudykit/react: everything around your task.
 *
 * `<Study>` is the whole thing. Its parts work on their own inside `<StudySessionProvider>`.
 * Import `@mmstudykit/react/styles.css` once, and change its `--mmsk-*` variables to match your
 * study.
 */
export { Study } from './study.js';
export type { StudyProps } from './study.js';

export {
  StudySessionProvider,
  useCameraPreview,
  useSensorQuality,
  useStudySession,
} from './context.js';
export type { StudyPhase, StudySession, StudySessionProviderProps } from './context.js';
export type { ConsentOptions } from './consent.js';
export { ConsentGate } from './gate.js';
export type { ConsentGateProps } from './gate.js';
export { CameraCheck, CameraPreview } from './camera-check.js';
export type { CameraCheckProps } from './camera-check.js';
export { PauseControls, SensorStatus, StudyBar } from './controls.js';
export { SensorIcon } from './icons.js';
export { Button, Screen } from './ui.js';
export type { ButtonProps, ScreenProps } from './ui.js';

export { Probes, useProbes } from './probes.js';
export type { AskOptions, ProbeControls, ProbesProps } from './probes.js';
export type {
  Probe,
  ProbeChoice,
  ProbeItem,
  ProbeResult,
  ProbeScale,
  ProbeSchedule,
} from './probe.js';

export { english } from './strings.js';
export { finnish, stringsFor } from './finnish.js';
export type { BrowserName, CameraAdvice, CameraProblem, Strings } from './strings.js';
