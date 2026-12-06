# jsPsych (`@mmstudykit/jspsych`)

Record a [jsPsych 8](https://www.jspsych.org) experiment: webcam face features, pointer, keystroke timing and page events, on the same clock as your trials. You keep your timeline as it is. The toolkit adds consent, the camera check, pausing, saving and leaving the study.

[`examples/jspsych`](../examples/jspsych) is a complete experiment in one HTML file.

## Quickstart

Download `mmstudykit.js` and `mmstudykit.css` from the [latest release](https://github.com/talhanayyar98/multimodal-study-kit/releases/latest) and put them next to your experiment.

> These files are not published yet. Until then, build them in a clone of the repository with `pnpm install && pnpm build:packages`. They’re in `packages/jspsych/dist`.

```html
<link rel="stylesheet" href="mmstudykit.css" />
<script src="mmstudykit.js"></script>
<script>
  const jsPsych = initJsPsych({ extensions: [{ type: mmsk.StudyExtension }] });

  const consent = {
    type: mmsk.ConsentTrial,
    title: 'Arrows',
    text_version: 'ethics-v3',
    information: '<p>Your ethics-approved information goes here.</p>',
    config: (participantId) => ({
      studyId: 'arrows-2026',
      participantId,
      sensors: [mmsk.page(), mmsk.pointer(), mmsk.keyboard()],
      sinks: [mmsk.httpSink({ url: 'https://data.example.org' })],
    }),
  };

  jsPsych.run({
    extensions: [{ type: mmsk.StudyExtension }], // marks every trial of this timeline
    timeline: [consent, ...yourTrials],
  });
</script>
```

`config` returns the same options as [`createSession()`](getting-started.md#record-a-session). `mmsk` contains everything from the toolkit's packages. With a bundler, install `@mmstudykit/jspsych`, `@mmstudykit/core` and `@mmstudykit/sensors`, and import `ConsentTrial` and `StudyExtension` from `@mmstudykit/jspsych` instead, and `@mmstudykit/jspsych/styles.css` once.

For the webcam, add `mmsk.face({ assets: 'mmstudykit-face/' })` and [its files](face.md#setup).

## What happens

1. **Consent**, as in the [React package](react.md#what-participants-see): each sensor with what it records and never records, then the camera check. If someone doesn't want to take part, the experiment doesn't go on.
2. **Your timeline**, below a bar with Pause and Leave study. Pausing holds the timeline after the current trial.
3. **Saving**, when the timeline ends. Your `on_finish` runs after that, so it's the place for the link back to your recruitment platform.

When someone leaves the study, everything recorded is deleted and the timeline stops. `on_finish` isn't called, so it can't save what was just deleted. If you also send data somewhere else during the experiment, delete it there with a [sink](../packages/core/src/sinks.ts) that has `onWithdraw`.

After a reload, the recording continues, but jsPsych starts the timeline again.

## Your trials in the data

Every trial becomes a marker named `trial`, at the moment it appeared. It holds everything jsPsych recorded about the trial, including what you add in `on_finish`, such as `correct`:

```python
from mmstudykit import load_session
s = load_session("session_abc123.zip")
trials = s.marker_table("trial")                 # one row per trial: condition, response, rt, …
trials.groupby("condition")["rt"].mean()

# Head movement from half a second before to three seconds after each trial appeared:
s.epochs("trial", (-500, 3000), "face.headpose", rate_hz=30)
```

- Responses are part of the trial, including which key was pressed. Say so in your information text.
- Values that don't fit into a marker (4 KB per trial), such as a mouse track, stay in jsPsych's own data. The console names them.
- Trials with `record_data: false` aren't marked.

jsPsych's own data gets the same times, in ms on the session's clock: `mmsk_t_start`, `mmsk_t_onset` and `mmsk_t_end`, plus `mmsk_session_id`. `mmsk_paused` is true if the participant paused during the trial. Leave those trials out when you analyse reaction times.

## Options of the consent trial

| Parameter         | What it does                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `statements`      | things to confirm one by one, such as `['I am 18 or older.']`                                                 |
| `required`        | sensors without which taking part makes no sense, such as `['face']`                                          |
| `contact`         | whom to ask, shown where participants might need help                                                         |
| `participant_id`  | the pseudonymous ID. By default it comes from `?pid=…` or `?PROLIFIC_PID=…`, or participants enter their code |
| `camera_check`    | `false` skips the camera check                                                                                |
| `language`        | `fi` shows the study's screens, and what each sensor records, in Finnish                                      |
| `strings`         | rewords or translates what participants see (see [`strings.ts`](../packages/react/src/strings.ts))            |
| `describe_sensor` | rewords or translates what each sensor records                                                                |

## Self-reports

Ask how people feel with jsPsych's own survey plugins, such as `survey-likert`, between trials. Each is a `trial` marker like any other, with the responses in its data.

## Your own consent

If your experiment already has a consent page, create the session yourself and hand it over. You then start and end it:

```js
const jsPsych = initJsPsych({
  extensions: [{ type: mmsk.StudyExtension, params: { session } }],
  on_finish: () => session.end(),
});
```
