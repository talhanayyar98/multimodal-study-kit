# Groups

Some studies have people work together: two people programming as a pair, a small group solving a problem, a tutor and a student. Each member takes part on their own computer or tablet. The kit records every member as usual, and puts them all on one timeline afterwards.

- Every member gives their own consent and has their own session and data. If one of them leaves the study, only their own data is deleted.
- The consent screen tells members what being in a group means.
- In Python, `load_group` gives you everyone's data on one clock, to within about a millisecond.

The kit doesn't match people up or start them together. Your task, such as a shared editor, does that, and the kit records what each member does in it.

## Set it up

Give every member the same group ID, and a role if your study has roles. Like participant IDs, you choose them, for example in the link you send each member:

```
https://study.example/?pid=P07&group=pair-03&role=driver
https://study.example/?pid=P08&group=pair-03&role=navigator
```

Then add two things to the session's configuration:

```tsx
import { httpSink, timeServer } from '@mmstudykit/core';

const params = new URLSearchParams(location.search);
const group = params.get('group') ?? '';
const role = params.get('role');

<Study
  title="Pair programming"
  config={(participantId) => ({
    studyId: 'pairs-2026',
    participantId,
    group: role ? { id: group, role } : { id: group },
    referenceClock: timeServer({ url: 'https://data.example.org' }),
    sensors: [page(), pointer(), keyboard(), face()],
    sinks: [httpSink({ url: 'https://data.example.org' })],
  })}
  …
/>
```

- `group`: the group's ID, the same for every member, and this member's `role` (optional). Both are 1 to 128 letters, digits and `. _ : -`.
- `referenceClock`: a clock that all members can read. `timeServer` uses your server's: the [receiver](../apps/receiver/README.md) answers it, and any other server can with [one small request](../spec/upload-protocol.md#get-time-optional). Use the server the data goes to.

The same options work in jsPsych's `ConsentTrial` and in `createSession()`.

## One clock for everyone

Every device's clock runs at its own pace. Two computers can disagree by seconds about the time of day, and drift apart by up to a few milliseconds a minute. So each member's session compares its clock with the server's while it records:

- 8 times when recording starts, after a pause, a reload, or when the page comes back after being hidden,
- 3 times every 30 seconds (`syncIntervalMs` changes that).

Each comparison is one small request with no data in it, and one row in the session's `clock.sync` stream: what the server's clock said, and how long the answer took. An answer is wrong by at most half the time it took, so the quick ones count most.

Without `referenceClock`, members are lined up by each device's own clock. That can be tens of milliseconds off, or more, and there's no way to tell afterwards.

### How accurate it is

| Measured                                                                                   | Result                                                                                    |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Three members in Chromium, Firefox and WebKit, and the server, all on one computer         | every marker within 0.6 ms of when it happened (one run on a Mac; the test allows 1.5 ms) |
| Simulated: a clock drifting by 80 ppm, a reload, uneven network delays (Python unit tests) | every marker and row within 1 ms                                                          |

Firefox and Safari round their clocks to 1 ms, which limits the first row. Over a real network, the alignment is wrong by at most about half the round trip of the comparisons it uses. `group.clock` gives that round trip for every member (`rtt_ms`), so you can report it in your paper.

The first row is the receiver's test [`group-browsers.test.ts`](../apps/receiver/test/group-browsers.test.ts). It triggers markers and reads the server's clock just before and after each one, so it knows when each marker really happened.

## Analyse it

```python
from mmstudykit import load_group

g = load_group("data/", group="pair-03")      # a folder of bundles, or a list of them
g.clock                                       # how well each member lines up
g.stream("keyboard.keystrokes")               # everyone's rows, with a participant column
g.align("face.headpose", rate_hz=30)          # one grid, one row per member and moment
g.epochs("probe", (-30_000, 0), "keyboard.keystrokes", of="P07")
# what everyone did in the 30 s before P07 said how they felt
```

Time `t` is in ms from when the first member started. [More in the Python guide](../python/mmstudykit/README.md#groups).

## Look at it

The demo's researcher view shows a group on one timeline when you open a folder with its members' recordings. [See an example](https://talhanayyar98.github.io/multimodal-study-kit/demo/view/?example=pair-1): two people who did the demo study at the same time. The [notebook](https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb) analyses them in Colab.

To record a group yourself, on your computer, run the receiver and the demo:

```sh
pnpm install && pnpm build
DATA_DIR=./data ORIGINS=http://localhost:3000 pnpm --filter @mmstudykit/receiver start
NEXT_PUBLIC_UPLOAD_URL=http://localhost:8787 pnpm --filter @mmstudykit/demo dev
```

Open `http://localhost:3000/study/?pid=P1&group=pair-1` in one browser and `http://localhost:3000/study/?pid=P2&group=pair-1` in another (or a private window), and take part in both. Then open `http://localhost:3000/view/` and choose the folder `apps/receiver/data`.

## What participants are told

The consent screen adds this to your information:

> You take part together with others, each on your own device. Your recording is put on one timeline with theirs, so that we can see what happened at the same moment. If you leave the study, only your own data is deleted.

It's also in `session.describe().group`, in English and Finnish. Your own information should say who the others are, if they can see each other's work during the task, and how you'll report results about groups.

## Limits

- Each member needs their own device. Two people at one screen and one camera can't be told apart yet.
- Members aren't matched or started together.
- If the server can't be reached, the session warns once and keeps trying. Stretches without any comparison fall back to the device's own clock, and `group.clock` says where.
- The researcher view lines members up by one offset per stretch. Python also fits how the clocks drift apart, which matters for sessions longer than a few minutes.
