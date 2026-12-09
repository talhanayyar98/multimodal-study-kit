# mmstudykit (Python)

Load session bundles exported by [multimodal-study-kit](../../README.md) into pandas.

To try it without installing anything, [open the notebook in Colab](https://colab.research.google.com/github/talhanayyar98/multimodal-study-kit/blob/main/notebooks/analyse-a-recording.ipynb). It analyses an example recording, or yours from the [demo study](https://talhanayyar98.github.io/multimodal-study-kit/demo/).

```sh
pip install mmstudykit
```

> This package is not published yet. Until then, install it from GitHub:
> `pip install "mmstudykit @ git+https://github.com/talhanayyar98/multimodal-study-kit#subdirectory=python/mmstudykit"`, or from a clone: `pip install ./python/mmstudykit`.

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

## Groups

When several people take part together, each on their own device, every member has their own
session. `load_group` puts them on one timeline, in ms from when the first member started:

```python
from mmstudykit import load_group

g = load_group("sessions/", group="pair-07")       # a folder of bundles, or a list of them
g.members                                          # participant ID → Session
g.stream("keyboard.keystrokes")                    # everyone's rows, with a participant column
g.align("face.headpose", rate_hz=30)               # one grid, one row per member and moment
g.epochs("probe", (-30_000, 0), "keyboard.keystrokes", of="P1")
# what everyone did in the 30 s before P1 reported how they felt
```

`load_groups("sessions/")` gives every group in a folder. A member who withdrew is listed in
`g.withdrawn`, with nothing to analyse.

How well the members line up depends on what their sessions compared their clocks with:

- With `timeServer` in the study ([guide](../../docs/groups.md)), to within about a millisecond on
  a good network. `g.clock` says how well, per member: `rtt_ms` is how long the comparisons took,
  and the alignment is wrong by at most about half of that.
- Without it, by each device's wall clock. That can be tens of milliseconds off, or more, and
  `g.clock` can't tell. `clock="wall"` forces this; `clock="reference"` refuses it.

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

`tests/test_notebook.py` runs [the notebook](../../notebooks/analyse-a-recording.ipynb) from top to
bottom on the [example recordings](../../examples/data/README.md). CI also runs it with the versions
of Python, pandas, NumPy and matplotlib that Colab has.
