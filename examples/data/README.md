# Example recordings

Recordings of the [demo study](../../apps/demo/README.md), for trying the researcher view and the
[notebook](../../notebooks/analyse-a-recording.ipynb) without recording anything yourself.

| File                                 | Who                                                  |
| ------------------------------------ | ---------------------------------------------------- |
| `reading.zip`                        | P01, alone                                           |
| `pair-1/P02.zip`<br>`pair-1/P03.zip` | P02 and P03, at the same time, as the group `pair-1` |

Nobody took part: [a script](../../apps/demo/scripts/examples.mjs) did, in a real browser, the way a
person might. It reads with the pointer drifting along the lines, changes one answer, and types with
a mistake. Each zip is what a participant downloads on the last page. The browser is listed as
`HeadlessChrome`.

The script doesn't allow the camera, so there's no face data: a test camera shows no face. To see
what the camera records, take part in the demo study yourself.

To make them again, for example after a change to the file format:

```sh
pnpm build:packages && pnpm --filter @mmstudykit/demo examples
```

The demo site serves them at `examples/`, and the notebook downloads them from GitHub.
