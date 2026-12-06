# React (`@mmstudykit/react`)

You write the task. `<Study>` adds the rest: consent, camera setup, pausing, reloads, saving and leaving the study.

[`apps/demo`](../apps/demo) is a complete Next.js study built this way.

## Quickstart

```sh
npm install @mmstudykit/core @mmstudykit/react @mmstudykit/sensors @mmstudykit/face
```

> These packages are not published yet. Until then, use them from a clone of the repository.

```tsx
'use client'; // only needed in Next.js
import { httpSink } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { Study, useStudySession } from '@mmstudykit/react';
import '@mmstudykit/react/styles.css';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { page } from '@mmstudykit/sensors/page';
import { pointer } from '@mmstudykit/sensors/pointer';

export default function ReadingStudy() {
  return (
    <Study
      title="Reading study"
      contact="reading-lab@example.org"
      config={(participantId) => ({
        studyId: 'reading-2026',
        participantId,
        sensors: [page(), pointer(), keyboard(), face()],
        sinks: [httpSink({ url: 'https://data.example.org' })],
      })}
      consent={{
        textVersion: 'ethics-v3',
        information: <p>Your ethics-approved information goes here.</p>,
        statements: ['I am 18 or older.', 'I take part voluntarily.'],
      }}
    >
      <Task />
    </Study>
  );
}

function Task() {
  const { mark, finish } = useStudySession();
  return (
    <button
      onClick={() => {
        mark('answered', { choice: 'B' });
        finish();
      }}
    >
      Done
    </button>
  );
}
```

`config` returns the same options as [`createSession()`](getting-started.md#record-a-session). The face sensor also needs [its files in your public folder](face.md#setup).

## Participant IDs

Send each participant a link with their pseudonymous ID: `https://your-study.example/?pid=P017`. Prolific's `PROLIFIC_PID` works too. People who arrive without an ID are asked for their participant code.

Use `participantParams` for other address parameters, or pass `participantId` yourself.

## What participants see

1. **Consent.** Your information, then each sensor with what it records and never records. Nothing is ticked in advance. They can save a copy, and the manifest stores a hash of exactly that text.
2. **Camera check**, if they allowed the camera: their picture and the one thing to improve, such as light or distance. If the camera is blocked, they get the steps for their browser.
3. **Your task**, below a bar with Pause and Leave study. While paused, the camera is off and the task is covered.
4. **Saving.** If the upload fails, the data stays on their device. They can try again or save it as a file.

After a reload they continue where the recording stopped. Your task starts from its first step, unless you save its progress yourself. Leaving deletes the data on their device and on your server.

There are no live hints such as "look at the screen" during the task, because they would change the behaviour you're measuring.

## Markers

`useStudySession()` gives your task what it needs:

| Function                       | Use it                                                              |
| ------------------------------ | ------------------------------------------------------------------- |
| `mark(name, data?)`            | in event handlers, e.g. for an answer                               |
| `markOnNextFrame(name, data?)` | in an effect, when something appears on screen                      |
| `finish()`                     | when the participant is done                                        |
| `pause()`, `resume()`          | to pause from your own code; participants already have their button |

In development, React's strict mode runs effects twice, so a marker set in an effect can appear twice. Production builds run them once.

## Self-reports during the task

A probe is a short set of questions that interrupts the task, such as "How do you feel right now?". Probes are how you get participants' own account of a moment, on the same clock as everything else:

```tsx
import type { Probe } from '@mmstudykit/react';

const feelings: Probe = {
  id: 'feelings',
  title: 'How do you feel right now?',
  items: [
    { id: 'frustrated', label: 'Frustrated', low: 'Not at all', high: 'Very' },
    { id: 'confused', label: 'Confused', low: 'Not at all', high: 'Very' },
    {
      type: 'choice',
      id: 'focus',
      label: 'Where was your mind just now?',
      options: [
        { value: 'task', label: 'On the task' },
        { value: 'elsewhere', label: 'Somewhere else' },
      ],
    },
  ],
  // Every 2 minutes of task time, give or take 30 seconds. Leave it out to ask only from your code.
  schedule: { every: 120_000, jitter: 30_000 },
};

<Study probes={[feelings]} …>
```

Ask one yourself when something happens in the task, such as a failed test run:

```tsx
const { ask } = useProbes();
const result = await ask('feelings', { reason: 'tests_failed' }); // null if the study ended first
```

How it behaves:

- **Scheduled probes count task time.** Pauses, time with the page in the background and time spent answering don't count. A scheduled probe waits until the participant hasn't typed or clicked for 2 seconds (`quiet`), so it doesn't cut a word in half, but no longer than 30 seconds (`maxWait`). `limit` caps how many times it's asked. Asking a probe yourself restarts its own countdown.
- **Participants can skip**, with Skip or Escape, unless you set `skippable: false`. One answer is enough to send it, or all of them with `requireAll: true`. `timeout` closes it unanswered after that much task time.
- **Focus goes back** to where it was, such as the text field someone was typing in.
- Recording carries on while a probe is open. Keys and clicks on it are recorded like any others; the probe's own times tell you which ones they were.

Scales have 5 points by default. Use `points` (2 to 11) and `start` for others, such as `start: 0, points: 11`, or `labels` to name every point. Items are your instrument: use the validated wording your study needs, and translate it yourself.

Each probe becomes one `probe` marker at the moment it appeared (`source: frame`), with this data:

| Key        | What it is                                                              |
| ---------- | ----------------------------------------------------------------------- |
| `probe`    | the probe's `id`                                                        |
| `trigger`  | `schedule`, or `ask` if your code asked                                 |
| `reason`   | what you passed to `ask()`, or null                                     |
| `outcome`  | `answered`, `skipped` or `timeout`                                      |
| `rt`       | ms from appearing to the answer                                         |
| `paused`   | true if the study was paused while it was open; `rt` then includes that |
| _item ids_ | the value chosen for each item, or null                                 |

In Python, `s.marker_table("probe")` is one row per probe with a column per item, and `s.epochs("probe", (-30_000, 0), "keyboard.keystrokes")` is what happened in the 30 seconds before each one.

## Languages

`language="fi"` shows every screen, and what the built-in sensors record, in Finnish. English is the default. Write your own texts, such as the information sheet, statements and probes, in the same language. Set `<html lang="fi">` too, so screen readers pronounce it right.

```tsx
<Study language="fi" consent={{ textVersion: 'ethics-v3-fi', … }} …>
```

The consent record stores the version and a hash of the exact text shown, so put the language in `textVersion`.

Have a native speaker check the Finnish before your ethics committee sees it. For other languages, pass `strings` (every key of [`strings.ts`][strings]) and `consent.describeSensor`. Your own sensors receive the language in `describe(language)`.

## Options

| Option                              | What it does                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| `consent.required`                  | sensor IDs without which taking part makes no sense, e.g. `['face']`           |
| `consent.describeSensor`            | translates or rewords what a sensor records                                    |
| `cameraCheck={false}`               | skips the camera check                                                         |
| `probes`                            | questions during the task (see [above](#self-reports-during-the-task))         |
| `language`                          | `fi` for Finnish (see [Languages](#languages))                                 |
| `contact`                           | whom to ask, shown with the session's code where people might need help        |
| `strings`                           | translates or rewords everything else (see [`strings.ts`][strings])            |
| `finished`, `declined`, `withdrawn` | replace those last pages, e.g. with the link back to your recruitment platform |

[strings]: ../packages/react/src/strings.ts

To match your study's look, set the CSS variables:

```css
.mmsk {
  --mmsk-accent: #7a1f5c;
  --mmsk-radius: 0;
}
```

The stylesheet is in a cascade layer, so your own rules win without `!important`.

## Your own layout

`<Study>` is made of parts that you can also use on their own, inside `<StudySessionProvider session={…}>` with a session from `createSession()`:

- `<ConsentGate>`: consent, starting, saving and leaving
- `<CameraCheck>` and `<CameraPreview>`
- `<StudyBar>`, or its parts `<SensorStatus>` and `<PauseControls>`
- `<Screen>`, `<Button>` and `<SensorIcon>`, to make your own pages look the same
- `useSensorQuality(sensorId)`: live quality, about once per second
- `<Probes probes={…}>` around your task, and `useProbes()` inside it
- `useCameraPreview()`: the live camera picture as a `MediaStream`. When you remove a video that showed it, set its `srcObject` to `null`, or the face sensor can miss pictures for a while

## Data left on a device

When someone closes the tab before their data is sent, it stays in that browser. On a lab computer, you can collect it later:

```ts
import { httpSink, listStoredSessions } from '@mmstudykit/core';

for (const stored of await listStoredSessions({ studyId: 'reading-2026' }))
  await stored.deliver([httpSink({ url: 'https://data.example.org' })]);
```
