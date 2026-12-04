import { describe, expect, it } from 'vitest';

import { browserName, cameraAdvice } from '../src/advice.js';

const good = {
  face_present_ratio: 1,
  brightness: 0.5,
  face_x: 0.5,
  face_y: 0.5,
  face_width: 0.25,
};

describe('cameraAdvice', () => {
  it('waits for the first report that looked at frames', () => {
    expect(cameraAdvice(null, 0.9)).toBe('waiting');
    expect(cameraAdvice({ face_present_ratio: null }, 0.9)).toBe('waiting');
  });

  it('says the one thing that helps most', () => {
    expect(cameraAdvice(good, 0.9)).toBe('good');
    expect(cameraAdvice({ ...good, face_width: 0.06 }, 0.9)).toBe('closer');
    expect(cameraAdvice({ ...good, face_width: 0.7 }, 0.9)).toBe('back');
    expect(cameraAdvice({ ...good, face_x: 0.85 }, 0.9)).toBe('centre');
    expect(cameraAdvice({ ...good, brightness: 0.05 }, 0.9)).toBe('dark');
  });

  it('explains a missing face by the light, if the light is the likely reason', () => {
    const missing = { face_present_ratio: 0.1, face_x: null, face_y: null, face_width: null };
    expect(cameraAdvice({ ...missing, brightness: 0.5 }, 0.9)).toBe('no-face');
    expect(cameraAdvice({ ...missing, brightness: 0.1 }, 0.9)).toBe('dark');
    expect(cameraAdvice({ ...missing, brightness: 0.95 }, 0.9)).toBe('bright');
  });
});

describe('browserName', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36', 0, 'chromium'],
    ['Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/145.0', 0, 'firefox'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/19.0 Safari/605.1.15', 0, 'safari'],
    // An iPad says it's a Mac, but has a touch screen.
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/19.0 Safari/605.1.15',
      5,
      'safariTouch',
    ],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) CriOS/140.0', 5, 'safariTouch'],
  ])('%s', (agent, touchPoints, name) => {
    expect(browserName(agent, touchPoints)).toBe(name);
  });
});
