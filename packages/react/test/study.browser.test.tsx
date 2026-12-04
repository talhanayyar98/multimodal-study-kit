/** The participant's whole way through a study, with a camera whose problems the test controls. */
import { MemoryStore } from '@mmstudykit/core';
import type { Sensor, SessionConfig, Sink } from '@mmstudykit/core';
import axe from 'axe-core';
import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';

import { recordingSink } from '../../core/test/browser.js';
import { Study, useStudySession } from '../src/index.js';
import type { StudyProps } from '../src/index.js';
import '../src/styles.css';

interface FakeCamera extends Sensor {
  /** What it reports, many times per second. */
  quality: Record<string, unknown>;
  /** Codes of the errors that the next starts fail with. */
  problems: string[];
  on: boolean;
}

const GOOD = { face_present_ratio: 1, brightness: 0.5, face_x: 0.5, face_y: 0.5, face_width: 0.25 };

function fakeCamera(...problems: string[]): FakeCamera {
  return {
    id: 'camera',
    package: 'test',
    version: '0.0.0',
    quality: { ...GOOD },
    problems,
    on: false,
    stream: null,
    config: () => ({}),
    streams: () => [
      {
        name: 'camera.frames',
        kind: 'samples',
        format: 'csv',
        nominalRateHz: 10,
        timestampSource: 'performance.now',
        columns: [{ name: 'value', type: 'number', unit: '1', description: 'A value.' }],
      },
    ],
    describe: () => ({
      title: 'Webcam',
      summary: 'Your camera image is analysed on your device.',
      records: ['Where your face is'],
      neverRecords: ['The video'],
      rateHz: 10,
    }),
    start(ctx) {
      const code = this.problems.shift();
      if (code) throw Object.assign(new Error(`camera: ${code}`), { code });
      this.on = true;
      const timer = setInterval(() => {
        ctx.reportQuality({ ...this.quality });
      }, 50);
      ctx.signal.addEventListener('abort', () => {
        clearInterval(timer);
      });
    },
    stop() {
      this.on = false;
    },
    pause() {
      this.on = false;
    },
    resume() {
      this.on = true;
    },
  };
}

function Task(): ReactNode {
  const { finish, mark } = useStudySession();
  return (
    <div>
      <h1>The task</h1>
      <button
        type="button"
        onClick={() => {
          mark('answer');
          finish();
        }}
      >
        Done
      </button>
    </div>
  );
}

let root: Root | null = null;
let participant = 0;

/** A new participant each time, so no test resumes another one's session. */
function show(config: Partial<SessionConfig>, props: Partial<StudyProps> = {}): () => void {
  const id = `P${++participant}`;
  const store = new MemoryStore();
  const render = () => {
    const container = document.createElement('main');
    document.body.replaceChildren(container);
    root = createRoot(container);
    root.render(
      <StrictMode>
        <Study
          title="Test study"
          participantId={id}
          contact="lab@example.org"
          config={(participantId) => ({
            studyId: 'react-test',
            participantId,
            sensors: [],
            sinks: [],
            storage: store,
            ...config,
          })}
          consent={{
            textVersion: 'v1',
            information: <p>You’ll do a task.</p>,
            statements: ['I am 18 or older.'],
          }}
          {...props}
        >
          <Task />
        </Study>
      </StrictMode>,
    );
  };
  render();
  return () => {
    root?.unmount();
    render();
  };
}

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const heading = (name: string) => page.getByRole('heading', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const box = (name: string) => page.getByRole('checkbox', { name });

async function accessible(): Promise<void> {
  const { violations } = await axe.run(document, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
}

async function agree(): Promise<void> {
  await box('Webcam').click();
  await box('I am 18 or older.').click();
  await button('Agree and continue').click();
}

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('<Study>', () => {
  it('asks for consent, records the exact text shown, and finishes', async () => {
    const camera = fakeCamera();
    const { sink, result } = recordingSink();
    show({ sensors: [camera], sinks: [sink] }, { cameraCheck: false });

    await expect.element(heading('Test study')).toHaveFocus();
    expect(document.querySelectorAll('input:checked')).toHaveLength(0);
    await accessible();

    // Forgotten boxes are named and get the focus; nothing starts.
    await button('Agree and continue').click();
    await expect.element(box('I am 18 or older.')).toHaveFocus();
    await expect.element(page.getByText('Tick this to take part.')).toBeVisible();
    await accessible();
    expect(camera.on).toBe(false);

    // The participant's copy is the text that the manifest proves they saw.
    const blobs: Blob[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return 'blob:copy';
    });
    await button('Save a copy of this page').click();
    const copy = (await blobs[0]?.text()) ?? '';
    for (const part of [
      'You’ll do a task.',
      'Where your face is',
      'The video',
      'I am 18 or older.',
    ])
      expect(copy).toContain(part);
    expect(copy).not.toContain('Tick this');

    await agree();
    await expect.element(heading('The task')).toBeVisible();
    await accessible();
    await button('Done').click();
    await expect.element(heading('Thank you for taking part')).toHaveFocus();

    const { manifest, streams } = await result;
    expect(manifest.consent).toMatchObject({
      textVersion: 'v1',
      textSha256: await sha256(copy),
      decisions: { camera: 'granted' },
    });
    expect(streams['task.markers']?.map((m) => m.name)).toEqual(['answer']);
  });

  it('lets people decline, and change their mind', async () => {
    const camera = fakeCamera();
    show({ sensors: [camera] });
    await button('Don’t take part').click();
    await expect.element(heading('No problem')).toBeVisible();
    expect(camera.on).toBe(false);
    await button('Go back').click();
    await expect.element(heading('Test study')).toBeVisible();
  });

  it('says which sensor the study needs', async () => {
    show(
      { sensors: [fakeCamera()] },
      { consent: { textVersion: 'v1', information: null, required: ['camera'] } },
    );
    await button('Agree and continue').click();
    await expect.element(page.getByRole('checkbox', { name: /Webcam/ })).toHaveFocus();
    await expect.element(page.getByText(/“Webcam” is needed to take part/)).toBeVisible();
  });

  it('explains a blocked camera, tries again, and checks the picture', async () => {
    const camera = fakeCamera('permission-denied', 'in-use');
    camera.quality = { ...GOOD, face_width: 0.05 };
    const stream = new MediaStream();
    Object.assign(camera, { stream });
    const { sink, result } = recordingSink();
    show({ sensors: [camera], sinks: [sink] });
    await agree();
    await expect.element(heading('Webcam isn’t working yet')).toHaveFocus();
    await expect.element(page.getByText(/Your browser is blocking the camera/)).toBeVisible();
    expect(document.querySelectorAll('ol li').length).toBeGreaterThan(1);
    await accessible();

    await button('Try again').click();
    await expect.element(page.getByText(/Another app is using the camera/)).toBeVisible();
    await button('Try again').click();

    await expect.element(heading('Check your camera')).toBeVisible();
    await expect.element(page.getByText('Move a little closer.')).toBeVisible();
    await expect.element(button('Continue anyway')).toBeVisible();
    await accessible();
    camera.quality = { ...GOOD };
    await expect.element(page.getByText('You’re all set.')).toBeVisible();
    const preview = document.querySelector('video');
    expect(preview?.srcObject).toBe(stream);
    await button('Continue').click();

    await button('Done').click();
    expect(preview?.srcObject).toBeNull(); // Or the sensor gets no pictures for a while.
    const { streams } = await result;
    expect(streams['task.markers']?.map((m) => [m.name, m.data])).toEqual([
      ['camera_check', expect.objectContaining({ passed: true, brightness: 0.5 })],
      ['answer', null],
    ]);
  });

  it('can go on without a sensor, and doesn’t bring it up again', async () => {
    show({ sensors: [fakeCamera('not-found')] });
    await agree();
    await button('Continue without it').click();
    await expect.element(heading('The task')).toBeVisible();
    expect(page.getByText('Webcam stopped').query()).toBeNull();
  });

  it('never takes the task away when a sensor breaks, and offers to fix it', async () => {
    const camera = fakeCamera();
    show({ sensors: [camera] }, { cameraCheck: false });
    await agree();
    await expect.element(heading('The task')).toBeVisible();
    camera.quality = { error: 'camera disconnected' };
    await expect.element(page.getByText('Webcam stopped')).toBeVisible();
    await expect.element(heading('The task')).toBeVisible();

    camera.problems = ['not-found'];
    await button('Fix').click();
    camera.quality = { ...GOOD };
    await button('Try again').click();
    await expect.element(page.getByText(/No camera was found/)).toBeVisible();
    await accessible();
    await button('Try again').click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(heading('The task')).toBeVisible();
  });

  it('turns the camera off and covers the task while paused', async () => {
    const camera = fakeCamera();
    show({ sensors: [camera] }, { cameraCheck: false });
    await agree();
    await button('Pause').click();
    await expect.element(page.getByText(/your camera is off/)).toBeVisible();
    expect(camera.on).toBe(false);
    await accessible();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave study' }).click();
    await button('Stay in the study').click();
    await button('Continue').click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(camera.on).toBe(true);

    // Deciding whether to leave is a pause, too.
    await button('Leave study').click();
    await expect.element(heading('Leave the study?')).toBeVisible();
    expect(camera.on).toBe(false);
    await button('Stay in the study').click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(camera.on).toBe(true);
  });

  it('deletes everything when someone leaves, and keeps trying if a server can’t be reached', async () => {
    let reachable = false;
    const onWithdraw = vi.fn(() =>
      reachable ? Promise.resolve() : Promise.reject(new Error('offline')),
    );
    const sink: Sink = { name: 'server', onEnd: () => Promise.resolve(), onWithdraw };
    show({ sensors: [fakeCamera()], sinks: [sink] }, { cameraCheck: false });
    await agree();
    await button('Leave study').click();
    await button('Delete my data and leave').click();
    await expect.element(heading('Part of your data isn’t deleted yet')).toBeVisible();
    await expect.element(page.getByText(/lab@example.org and mention code/)).toBeVisible();
    reachable = true;
    await button('Try again').click();
    await expect.element(heading('You left the study')).toBeVisible();
    expect(onWithdraw).toHaveBeenCalledTimes(2);
  });

  it('keeps the data when delivery fails, and tries again', async () => {
    let reachable = false;
    const sink: Sink = {
      name: 'server',
      onEnd: () => (reachable ? Promise.resolve() : Promise.reject(new Error('offline'))),
    };
    show({ sensors: [fakeCamera()], sinks: [sink] }, { cameraCheck: false });
    await agree();
    await button('Done').click();
    await expect.element(heading('Your answers aren’t sent yet')).toBeVisible();
    await accessible();
    reachable = true;
    await button('Try again').click();
    await expect.element(heading('Thank you for taking part')).toBeVisible();
  });

  it('continues the session when the page comes back', async () => {
    const camera = fakeCamera();
    const { sink, result } = recordingSink();
    const again = show({ sensors: [camera], sinks: [sink] }, { cameraCheck: false });
    await agree();
    await expect.element(heading('The task')).toBeVisible();
    again();
    await expect.element(heading('Welcome back')).toBeVisible();
    await button('Continue').click();
    await button('Done').click();
    await expect.element(heading('Thank you for taking part')).toBeVisible();
    expect((await result).manifest.clock.segments).toHaveLength(2);
  });

  it('asks for a participant code if the address has none', async () => {
    const config = vi.fn((participantId: string) => ({
      studyId: 'react-test',
      participantId,
      sensors: [],
      sinks: [],
      storage: new MemoryStore(),
    }));
    const container = document.createElement('main');
    document.body.replaceChildren(container);
    root = createRoot(container);
    root.render(
      <Study title="Test study" config={config} consent={{ textVersion: 'v1', information: null }}>
        <Task />
      </Study>,
    );
    const code = page.getByLabelText('Participant code');
    await code.fill('two words');
    await button('Continue').click();
    await expect.element(code).toHaveFocus();
    await expect.element(page.getByText(/Enter the code exactly/)).toBeVisible();
    await accessible();
    await code.fill(' P-042 ');
    await button('Continue').click();
    await expect.element(heading('Test study')).toBeVisible();
    expect(config).toHaveBeenCalledExactlyOnceWith('P-042');
  });
});
