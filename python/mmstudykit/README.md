# mmstudykit (Python)

Load session bundles exported by [multimodal-study-kit](../../README.md) into pandas.

```sh
pip install mmstudykit
```

> This package is not published yet. Until then, install it from a clone: `pip install ./python/mmstudykit`.

```python
from mmstudykit import load_session

s = load_session("session_abc123.zip")       # or the unzipped session_abc123/ folder
s.status                                     # 'completed', 'incomplete' or 'withdrawn'
list(s.streams)                              # ['session.events', 'task.markers', 'pointer.move', …]
s.streams["pointer.move"]                    # DataFrame; t = ms since session start, shared by all streams
s.markers                                    # task.markers: t, name, source, data
s.stream_info("pointer.move")["columns"]     # units and descriptions, straight from the manifest
s.manifest["consent"]["decisions"]           # the full manifest is a dict
```

Column types come from the manifest: `number` → `float64`, `integer` → `Int64`, `boolean` →
`boolean`, `enum` → `category` (with the declared categories), `string` → `string`, and nested
`object` values (JSONL streams only) stay Python dicts. Missing values are `NA`. In CSV files only an empty
field counts as missing, so a string such as `"NA"` stays a string.

## One time grid

Streams are recorded at different rates. `align` gives them the same times:

```python
s.align(["face.headpose", "face.blendshapes"], rate_hz=30)
# t, face.headpose.yaw, face.headpose.pitch, …, face.blendshapes.jaw_open, …
```

- `method`: the `"nearest"` sample (default), the `"previous"` one, or `"linear"` in between.
- `max_gap_ms`: how far away a sample may be, by default 100 ms. Further away, the value is missing.

Values are never carried across a pause or a page reload. The pointer only reports when it moves. To
carry its position forward while it rests, use `method="previous", max_gap_ms=None`.

## Around an event

`epochs` cuts a window around every marker with the same name:

```python
e = s.epochs("trial", window=(-500, 3000), streams="face.headpose", rate_hz=30)
e.groupby(["marker.condition", "time"])["face.headpose.yaw"].mean()   # the average course
```

`time` is in ms from the marker, and whatever you stored with the marker is there as `marker.…`.
Without `rate_hz` you get the rows as they were recorded, such as every keystroke in the window.

`s.marker_table("trial")` is one row per marker. With [jsPsych](../../docs/jspsych.md), that's one row
per trial, with its response and reaction time.

Self-reports from [probes](../../docs/react.md#self-reports-during-the-task) work the same way:

```python
s.marker_table("probe")                                    # one row per probe, a column per question
s.epochs("probe", (-30_000, 0), "keyboard.keystrokes")     # the 30 s before each one appeared
```

## Files

Streams load on first access and are cached. A zip is read in place, without extracting it.

## Development

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
mypy && pytest
```

`tests/test_roundtrip.py` reads bundles written by the TypeScript exporter. Run it through
`pnpm roundtrip` from the repository root.
