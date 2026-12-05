import type { ReactNode } from 'react';

/** Drawn on a 24 × 24 grid with round strokes. No text, so the recorded consent text is the same. */
const ICONS = {
  // Sensors, by their ID.
  face: 'M12 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M12 17v4M7.5 21h9',
  pointer: 'M5 4l14 5.8-6.1 2.1L10.8 18zM13.6 12.6L19 18',
  keyboard:
    'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2M7 10h0M10.3 10h0M13.7 10h0M17 10h0M8.5 14h7',
  page: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M9 8h6M9 12h6M9 16h3',
  sensor: 'M3 12h3.5l3-7 5 14 3-7H21',
  // Moments of the study.
  done: 'M5 12.5l4.5 4.5L19 7.5',
  problem: 'M12 6v7.5M12 17.5h0',
  back: 'M5 12a7 7 0 1 0 2.5-5.4M5 4v4.5h4.5',
  window:
    'M9 4h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M16 18.5a1.5 1.5 0 0 1-1.5 1.5H6a2 2 0 0 1-2-2v-7',
  pause: 'M9 6v12M15 6v12',
  leave: 'M14 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7M11 12h9M16.5 8.5L20 12l-3.5 3.5',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }): ReactNode {
  return (
    <svg className="mmsk-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** A sensor's symbol. Decorative: always show the sensor's name, too. */
export function SensorIcon({ sensorId }: { sensorId: string }): ReactNode {
  const known = sensorId === 'face' || sensorId === 'pointer' || sensorId === 'keyboard';
  return (
    <span className="mmsk-sensor" data-sensor={sensorId}>
      <Icon name={known || sensorId === 'page' ? sensorId : 'sensor'} />
    </span>
  );
}
