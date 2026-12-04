# jsPsych example

A reaction time task in one plain HTML file ([`index.html`](index.html)), recorded with [multimodal-study-kit](../../docs/jspsych.md). Participants see consent first, can pause and leave at any time, and get their data as a download at the end.

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/example-jspsych dev    # open the printed address with ?pid=P001
```

The build puts the study and the files it needs into `dist/`. That folder is all you need to upload to a web server.

In Python:

```python
from mmstudykit import load_session
trials = load_session("session_….zip").marker_table("trial")
trials.groupby("condition")["rt"].mean()
```
