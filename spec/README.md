# Session bundle format

This folder is the **language-neutral contract** between the browser toolkit (which writes bundles) and any reader (the `mmstudykit` Python package, R scripts, your own tools).

| File                   | What it is                                                                   |
| ---------------------- | ---------------------------------------------------------------------------- |
| `manifest.schema.json` | JSON Schema (2020-12) for `manifest.json`, currently **v0.1.0 (draft)**      |
| `fixtures/`            | Example bundles. Both the TypeScript and Python test suites run against them |
| `upload-protocol.md`   | How `httpSink` sends sessions to a server                                    |

## Bundle layout

```
session_<sessionId>/              the zip (session_<sessionId>.zip) contains this folder
  manifest.json        self-describing metadata: IDs, consent record, clock, sensors, stream schemas + stats
  streams/
    session.events.jsonl      always present: start, segments, pauses, discontinuities, sensor errors, end
    task.markers.jsonl        always present: mark() / markOnNextFrame() markers
    clock.sync.csv            with a reference clock: how the session clock relates to it
    <sensor>.<stream>.csv     regular numeric series and flat events
    <sensor>.<stream>.jsonl   irregular events with nested payloads
```

Every stream listed in `manifest.streams` has a file, even if it has no rows (CSV: header only;
JSONL: empty). A withdrawn session's bundle is the manifest alone, with `streams: []`.

## Conventions

- Every stream's first column/key is `t`: **milliseconds since session start on one shared monotonic clock**. Rows in every file are in non-decreasing `t` order.
- CSV: RFC 4180, UTF-8 (no BOM), LF line endings (fields may contain quoted CR/LF), header row, snake_case column names, booleans `0`/`1`.
  - An **empty field means missing**. An empty string can't be distinguished from missing in CSV (pandas and R read both the same way), so writers write empty strings as missing. Only an empty field is missing: `NA` or `null` are ordinary strings.
  - Numbers with a declared `precision` are written with exactly that many decimals. Others use the shortest form that round-trips, which can include an exponent (`1e-7`).
- JSONL: one JSON object per line, with every declared key present (`null` = missing). Numbers with a declared `precision` are rounded to it.
- Manifest keys are camelCase; stream and column names are snake_case.
- `stats.intervalMs` (sample streams only) summarizes the intervals between consecutive `t`: `sd` is the sample standard deviation (n − 1), and `p50`/`p95` use linear interpolation (numpy's default).
- Zip entries all carry the timestamp 1980-01-01 00:00. Zip timestamps are local time, so real ones would reveal the participant's timezone, which the manifest deliberately omits.
- `schemaVersion` is semver. Readers accept the same major version and ignore unknown fields. Until 1.0.0, minor versions may break compatibility (the changelog will say so).

## Groups

When several people take part together, each on their own device, every member has their own bundle. Their manifests share `group.id`, and may give each member a `group.role`. Nothing else links them: withdrawing deletes only that member's bundle.

Each device's clock runs at its own pace, so `t` of one member isn't `t` of another. Two things relate them:

- `clock.sync` (with a reference clock, usually the researcher's server, see [`GET /time`](upload-protocol.md#get-time-optional)): each row is one comparison. At session time `t`, the reference clock said `reference`, give or take half of `rtt`. Rows come in bursts: when recording starts or comes back, and every `clock.reference.intervalMs` while it runs.
- `clock.anchors` in every manifest: the device's wall clock at session time `t`. Less accurate, and sometimes much less: wall clocks can be off by seconds and are adjusted while running.

To put a member's `t` on the group's timeline, fit `reference − t` as a straight line in `t`, separately for each clock segment and between `suspend` and `wallclock-jump` discontinuities (the clock may have stood still there). Trust quick rows more: a slow answer may have been slow on the way there or back, and that can't be told apart. The Python package keeps, in each minute, the rows nearly as quick as that minute's quickest, and weighs them by `rtt`. It does this in `load_group`.

## Markers with a known shape

Marker names and data are the researcher's, with two exceptions that tools can rely on:

- `trial`: one per jsPsych trial, at the frame it appeared (`source: jspsych`), with everything jsPsych recorded about it.
- `probe`: one per self-report from `@mmstudykit/react`, at the frame it appeared (`source: frame`). Its data has `probe` (the probe's id), `trigger` (`schedule` or `ask`), `reason` (string or null), `outcome` (`answered`, `skipped` or `timeout`), `rt` (ms from appearing to the answer), `paused` (boolean), and one key per item with the value chosen (number, string or null).

The design rationale is in [`PLAN.md` §6](../PLAN.md#6-export-format).
