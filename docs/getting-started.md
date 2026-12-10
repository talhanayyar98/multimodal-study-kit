# Getting started

How is your study built?

- **With React:** see the [React guide](react.md).
- **With jsPsych:** see the [jsPsych guide](jspsych.md).
- **With anything else:** go on here.

To see what it looks like first, [take part in the demo study](https://talhanayyar98.github.io/multimodal-study-kit/demo/) and look at your recording as a researcher. Then [analyse it in Colab](https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb). Or run the demo from [the repository](../README.md#development):

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/demo dev
```

## Install

```sh
npm install @mmstudykit/core @mmstudykit/sensors @mmstudykit/face
npx mmstudykit-face copy-assets public/mmstudykit-face
```

> These packages are not published yet. Until then, use them from a clone of the repository.

The second command is for the face sensor. It copies MediaPipe’s engine and model, about 19 MB. They’re served from your own site, so participants’ browsers contact no one else. [More about the face sensor](face.md#setup)

## Record a session

```ts
import { createSession, downloadSink } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { page } from '@mmstudykit/sensors/page';
import { pointer } from '@mmstudykit/sensors/pointer';

const session = await createSession({
  studyId: 'reading-pilot',
  participantId: 'P017', // pseudonymous, provided by you, never collected automatically
  sensors: [
    page(),
    pointer(), // + enter/leave of elements you tag with data-mmsk-aoi="…"
    keyboard(), // timing + key category only
    face({ fps: 15 }), // features only; video never leaves the device
  ],
  sinks: [downloadSink()],
});

// Show session.describe() in your consent form, then record the participant's choices.
// Sensors that aren't granted never start.
await session.consent({
  textVersion: 'ethics-v3',
  granted: ['page', 'pointer', 'keyboard', 'face'],
});
await session.start();

await session.markOnNextFrame('stimulus_onset', { itemId: 3 }); // right after you render it
// … your task …
await session.end(); // downloads session_<id>.zip
```

With `language: 'fi'` in the options, `session.describe()` gives what the built-in sensors record in Finnish.

If the page reloads during a session, `createSession()` returns the same session with `resumed: true`. Call `start()` again, and it goes on. [`examples/vanilla`](../examples/vanilla) is a complete study page that does this.

Participants can pause with `session.pause()` and leave with `session.withdraw()`, which deletes their data. Give them a button for both.

## Collect the data

`downloadSink()` saves each session as a zip file on the participant’s computer. To collect sessions on your server, use `httpSink()` with [the receiver](../apps/receiver/README.md) or with any server that follows the [upload protocol](../spec/upload-protocol.md).

## Look at it

```python
from mmstudykit import load_session
s = load_session("session_abc123.zip")
s.streams["pointer.move"]                                     # a pandas DataFrame, t = ms since the start
s.marker_table("trial")                                       # one row per marker, with its data
s.align(["face.headpose", "face.blendshapes"], rate_hz=30)    # several streams at the same times
s.epochs("trial", (-500, 3000), "face.headpose")              # the data around every marker
```

See [the Python package](../python/mmstudykit/README.md), and [the file format](../spec/README.md) for other languages. The example study also has a researcher view at `/view/`. Drop a recording on it to see what to check and every stream on one timeline. The files stay on your computer.
