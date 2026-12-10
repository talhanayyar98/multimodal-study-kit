# multimodal-study-kit

Record behavior in browser-based research studies: webcam face features, pointer movement, keystroke timing, page events and task markers. Everything is on one clock, and exported as files that Python and R read in one line.

**Try it:** [take part in the demo study][demo] (two minutes, and nothing is sent anywhere), then [analyse your recording in Colab][colab], without installing anything.

- **Private by design.** Pictures from the camera are analysed on the participant’s device and never stored or sent. What was typed isn’t recorded. Nothing contacts a server you didn’t set up.
- **Consent included.** Participants choose each sensor, and can pause or leave at any time. Leaving deletes their data.
- **Participants’ own words, on the same clock.** Ask short questions during the task, such as “How do you feel right now?”, on a schedule or when something happens. [Self-reports](docs/react.md#self-reports-during-the-task)
- **Groups.** People who work together, each on their own device, on one timeline to within about a millisecond. For pair programming, group work, tutoring. [Groups](docs/groups.md)
- **Measured timing.** [See how precise it is](docs/benchmarks.md), and what it costs your page.
- **In English and Finnish**, from the consent page to the last screen. [Languages](docs/react.md#languages)

> [!NOTE]
> **Version 0.1.0 is being prepared.** The packages are not published yet, so use them from a clone. Everything is tested in Chromium, Firefox and WebKit. The sign of the head-pose angles is still to be checked with a recorded face.

![The example study, and what a researcher sees of it](docs/public/demo.gif)

## With React

You write the task. `<Study>` adds consent, camera setup, pausing, reloads, saving and leaving the study. [Guide](docs/react.md)

```tsx
<Study
  title="Reading study"
  config={(participantId) => ({
    studyId: 'reading-2026',
    participantId,
    sensors: [page(), pointer(), keyboard(), face()],
    sinks: [httpSink({ url: 'https://data.example.org' })],
  })}
  consent={{ textVersion: 'ethics-v3', information: <Information /> }}
>
  <ReadingTask />
</Study>
```

## With jsPsych

It works with a plain HTML page and your existing jsPsych 8 timeline. Every trial becomes a marker on the same clock. [Guide](docs/jspsych.md)

```js
const jsPsych = initJsPsych({ extensions: [{ type: mmsk.StudyExtension }] });

jsPsych.run({
  extensions: [{ type: mmsk.StudyExtension }],
  timeline: [consent, ...yourTrials], // consent: a mmsk.ConsentTrial
});
```

## With anything else

Use the packages directly, in a few lines of JavaScript. [Guide](docs/getting-started.md)

## Then analyse it

```python
from mmstudykit import load_session
s = load_session("session_abc123.zip")
s.epochs("trial", (-500, 3000), "face.headpose")   # head movement around every trial
s.marker_table("probe")                            # every self-report, one row each
```

Or in your browser, on an example or your own recording: [![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)][colab]

[The Python package](python/mmstudykit/README.md) · [The file format, for other languages](spec/README.md) · [A server to collect the data](apps/receiver/README.md)

## Is it right for my study?

It’s for research with informed consent. You’re responsible for ethics approval and data protection. [What gets recorded, and what never is](docs/privacy.md)

It doesn’t infer emotions, engagement or cognitive states, and never will. In the EU, inferring emotions in schools and workplaces is prohibited, with few exceptions. [More about the EU AI Act](docs/privacy.md#eu-ai-act)

It targets the last two versions of Chrome, Edge and Firefox, and Safari 17 or later on Mac and iPad. Phones may work, but aren’t tested.

## Cite it

If you use it in your research, please cite it. Choose “Cite this repository” on GitHub, or see [CITATION.cff](CITATION.cff).

## Development

Read [how to contribute](CONTRIBUTING.md). [PLAN.md](PLAN.md) explains the design.

| Folder              | What it is                                                      |
| ------------------- | --------------------------------------------------------------- |
| `packages/`         | the npm packages: `core`, `sensors`, `face`, `react`, `jspsych` |
| `python/mmstudykit` | the Python package                                              |
| `apps/demo`         | a complete example study, and the researcher view               |
| `apps/receiver`     | a small server that collects sessions                           |
| `examples/`         | a study without a framework, a jsPsych experiment, example data |
| `notebooks/`        | a notebook that analyses a recording, for Colab                 |
| `spec/`             | the file format and the upload protocol                         |
| `docs/`             | the documentation, also [as a site][docs]                       |
| `benchmarks/`       | what measures [timing and performance](docs/benchmarks.md)      |

To run the example study:

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/demo dev
```

Turborepo and Next.js collect anonymous usage data from developers by default. Turn it off with `TURBO_TELEMETRY_DISABLED=1` and `NEXT_TELEMETRY_DISABLED=1`. CI does.

[Apache-2.0](LICENSE)

[docs]: https://talhanayyar98.github.io/multimodal-study-kit/
[demo]: https://talhanayyar98.github.io/multimodal-study-kit/demo/
[colab]: https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb
