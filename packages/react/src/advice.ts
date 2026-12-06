import type { BrowserName, CameraAdvice } from './strings.js';

const number = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** Face widths as a share of the picture. About 60 cm from a typical webcam it's a fifth. */
const MIN_FACE_WIDTH = 0.1;
const MAX_FACE_WIDTH = 0.5;

/** Live quality of a camera sensor → the one most useful thing to tell the participant. */
export function cameraAdvice(
  quality: Readonly<Record<string, unknown>> | null,
  minFacePresentRatio: number,
): CameraAdvice {
  const present = number(quality?.face_present_ratio);
  if (quality === null || present === null) return 'waiting';
  const brightness = number(quality.brightness);
  const x = number(quality.face_x);
  const y = number(quality.face_y);
  const width = number(quality.face_width);
  if (present < minFacePresentRatio) {
    if (brightness !== null && brightness < 0.25) return 'dark';
    return brightness !== null && brightness > 0.85 ? 'bright' : 'no-face';
  }
  if (brightness !== null && brightness < 0.12) return 'dark';
  if (width !== null && width < MIN_FACE_WIDTH) return 'closer';
  if (width !== null && width > MAX_FACE_WIDTH) return 'back';
  if (x !== null && y !== null && (Math.abs(x - 0.5) > 0.22 || Math.abs(y - 0.5) > 0.25))
    return 'centre';
  return 'good';
}

/** Which browser's menus to describe. Every browser on iPad and iPhone follows Safari's. */
export function browserName(userAgent: string, touchPoints: number): BrowserName {
  if (/iPad|iPhone/.test(userAgent) || (userAgent.includes('Macintosh') && touchPoints > 1))
    return 'safariTouch';
  if (userAgent.includes('Firefox/')) return 'firefox';
  return /Chrom(e|ium)\//.test(userAgent) ? 'chromium' : 'safari';
}
