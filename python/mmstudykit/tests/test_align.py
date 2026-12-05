"""align, epochs and marker_table on small sessions with known answers."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest

from mmstudykit import Session, load_session

FIXTURES = Path(__file__).resolve().parents[3] / "spec" / "fixtures"
NAN = float("nan")


def column(name: str, type: str, **more: Any) -> dict[str, Any]:
    return {"name": name, "type": type, "unit": None, "description": name, **more}


Make = Callable[..., Session]


@pytest.fixture
def make(tmp_path: Path) -> Make:
    """A session with a 10 Hz stream (x = t / 10), a sparse stream and some markers."""

    def build(
        *,
        ticks: list[float] | None = None,
        pauses: list[dict[str, Any]] | None = None,
        discontinuities: list[dict[str, Any]] | None = None,
        markers: list[tuple[float, str, Any]] | None = None,
    ) -> Session:
        ticks = [100.0 * i for i in range(11)] if ticks is None else ticks
        files = {
            "face.headpose": (
                [column("t", "number"), column("x", "number"), column("side", "enum", enumValues=["l", "r"])],
                "t,x,side\n" + "".join(f"{t},{t / 10},{'lr'[i % 2]}\n" for i, t in enumerate(ticks)),
            ),
            "pointer.button": (
                [column("t", "number"), column("n", "integer"), column("down", "boolean")],
                "t,n,down\n250,1,1\n620,2,0\n",
            ),
            "task.markers": (
                [column("t", "number"), column("name", "string"), column("data", "object")],
                "".join(
                    json.dumps({"t": t, "name": name, "data": data}) + "\n"
                    for t, name, data in markers or []
                ),
            ),
        }
        manifest = json.loads((FIXTURES / "minimal" / "manifest.json").read_text())
        manifest["session"]["pauses"] = pauses or []
        manifest["clock"]["discontinuities"] = discontinuities or []
        manifest["streams"] = []
        (tmp_path / "streams").mkdir()
        for name, (columns, text) in files.items():
            format = "csv" if text.startswith("t,") else "jsonl"
            file = f"streams/{name}.{format}"
            stats = {"lastT": 1000.0 if name == "face.headpose" else None}
            manifest["streams"].append(
                {"name": name, "format": format, "file": file, "columns": columns, "stats": stats}
            )
            (tmp_path / file).write_text(text)
        (tmp_path / "manifest.json").write_text(json.dumps(manifest))
        return load_session(tmp_path)

    return build


def same(got: pd.Series[Any], want: list[float]) -> None:
    np.testing.assert_allclose(got.to_numpy(dtype=float, na_value=NAN), want)


def test_align_covers_the_session_on_one_grid(make: Make) -> None:
    table = make().align(["face.headpose", "pointer.button"], rate_hz=5)
    assert list(table.columns) == [
        "t",
        "face.headpose.x",
        "face.headpose.side",
        "pointer.button.n",
        "pointer.button.down",
    ]
    same(table["t"], [0, 200, 400, 600, 800, 1000])
    same(table["face.headpose.x"], [0, 20, 40, 60, 80, 100])
    # Sparse events appear only where one is close enough. Types stay as the manifest says.
    same(table["pointer.button.n"], [NAN, 1, NAN, 2, NAN, NAN])
    assert str(table["pointer.button.n"].dtype) == "Int64"
    assert str(table["pointer.button.down"].dtype) == "boolean"
    assert isinstance(table["face.headpose.side"].dtype, pd.CategoricalDtype)


def test_methods(make: Make) -> None:
    s = make()
    same(s.align("face.headpose", 1000 / 150)["face.headpose.x"], [0, 10, 30, 40, 60, 70, 90])
    same(
        s.align("face.headpose", 1000 / 150, method="previous")["face.headpose.x"],
        [0, 10, 30, 40, 60, 70, 90],
    )
    linear = s.align("face.headpose", 1000 / 150, method="linear")
    same(linear["face.headpose.x"], [0, 15, 30, 45, 60, 75, 90])
    # What isn't a quantity can't be interpolated.
    assert linear["face.headpose.side"].tolist() == ["l", "r", "r", "l", "l", "r", "r"]


def test_previous_never_looks_ahead_and_can_hold_a_value(make: Make) -> None:
    held = make().align("pointer.button", 5, method="previous", max_gap_ms=None)
    same(held["pointer.button.n"], [NAN, NAN, 1, 1, 2, 2])


def test_a_gap_longer_than_the_limit_stays_missing(make: Make) -> None:
    s = make(ticks=[0, 100, 600, 700, 1000])
    same(s.align("face.headpose", 10)["face.headpose.x"], [0, 10, 10, NAN, NAN, 60, 60, 70, 70, 100, 100])
    linear = s.align("face.headpose", 10, method="linear", max_gap_ms=300)
    same(linear["face.headpose.x"], [0, 10, NAN, NAN, NAN, NAN, 60, 70, 80, 90, 100])


@pytest.mark.parametrize("method", ["nearest", "previous", "linear"])
def test_nothing_is_carried_across_a_pause_or_reload(make: Make, method: Any) -> None:
    s = make(
        ticks=[0, 100, 200, 500, 600, 900, 1000],
        pauses=[{"startT": 210, "endT": 490}],
        discontinuities=[{"t": 890, "kind": "reload-gap", "magnitudeMs": 280}],
    )
    table = s.align("face.headpose", 10, method=method, max_gap_ms=None)
    same(table["face.headpose.x"], [0, 10, 20, NAN, NAN, 50, 60, NAN, NAN, 90, 100])


def test_an_open_pause_lasts_until_the_end(make: Make) -> None:
    s = make(ticks=[0, 100, 200], pauses=[{"startT": 250, "endT": None}])
    held = s.align("face.headpose", 5, method="previous", max_gap_ms=None)
    same(held["face.headpose.x"], [0, 20, NAN, NAN, NAN, NAN])


TRIALS = [
    (300.0, "trial", {"condition": "easy", "rt": 250}),
    (310.0, "other", None),
    (700.0, "trial", {"condition": "hard"}),
]


def test_marker_table(make: Make) -> None:
    s = make(markers=TRIALS)
    trials = s.marker_table("trial")
    assert trials.index.tolist() == [300, 700]
    assert trials["condition"].tolist() == ["easy", "hard"]
    same(trials["rt"], [250, NAN])
    assert s.marker_table("other").shape == (1, 0)
    with pytest.raises(KeyError, match="have: 'other', 'trial'"):
        s.marker_table("trail")


def test_epochs_on_a_grid_share_their_times(make: Make) -> None:
    table = make(markers=TRIALS).epochs("trial", (-200, 400), "face.headpose", rate_hz=5)
    assert table["epoch"].tolist() == [0, 0, 0, 0, 1, 1, 1, 1]
    same(table["time"], [-200, 0, 200, 400] * 2)
    same(table["t"], [100, 300, 500, 700, 500, 700, 900, 1100])
    # The last time is after the end, but within the limit.
    same(table["face.headpose.x"], [10, 30, 50, 70, 50, 70, 90, 100])
    assert table["marker.condition"].tolist() == ["easy"] * 4 + ["hard"] * 4
    average = table.groupby("time")["face.headpose.x"].mean()
    same(average, [30, 50, 70, 85])


def test_epochs_as_recorded(make: Make) -> None:
    table = make(markers=TRIALS).epochs("trial", (-60, 120), ["face.headpose", "pointer.button"])
    assert table["epoch"].tolist() == [0, 0, 0, 1, 1]
    same(table["time"], [-50, 0, 100, 0, 100])
    same(table["face.headpose.x"], [NAN, 30, 40, 70, 80])
    same(table["pointer.button.n"], [1, NAN, NAN, NAN, NAN])
    assert str(table["pointer.button.n"].dtype) == "Int64"
    same(table["marker.rt"], [250, 250, 250, NAN, NAN])


def test_probes_are_one_row_each_and_cut_the_time_before_them(make: Make) -> None:
    """Self-reports from @mmstudykit/react are `probe` markers, as spec/README.md describes."""
    base = {"probe": "feelings", "trigger": "schedule", "reason": None, "paused": False}
    s = make(
        markers=[
            (400, "probe", {**base, "outcome": "answered", "rt": 2300.5, "frustrated": 4, "focus": "task"}),
            (800, "probe", {**base, "outcome": "skipped", "rt": 900, "frustrated": None, "focus": None}),
        ]
    )
    probes = s.marker_table("probe")
    assert probes.index.tolist() == [400, 800]
    assert probes["outcome"].tolist() == ["answered", "skipped"]
    same(probes["frustrated"], [4, NAN])
    # The behaviour in the 300 ms before each probe appeared, with its answers.
    before = s.epochs("probe", (-300, 0), "face.headpose", rate_hz=10)
    same(before.groupby("epoch")["face.headpose.x"].mean(), [25, 65])
    same(before.groupby("epoch")["marker.frustrated"].first(), [4, NAN])


def test_a_window_without_rows_is_empty(make: Make) -> None:
    table = make(markers=TRIALS).epochs("trial", (1, 20), "pointer.button")
    assert table.empty and "pointer.button.n" in table


def test_mistakes_are_explained(make: Make) -> None:
    s = make(markers=TRIALS)
    with pytest.raises(KeyError, match="face.headpose"):
        s.align("face.head", 10)
    with pytest.raises(ValueError, match="rate_hz"):
        s.align("face.headpose", 0)
    with pytest.raises(ValueError, match="method"):
        s.align("face.headpose", 10, method="closest")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="start before end"):
        s.epochs("trial", (100, -100), "face.headpose")
    with pytest.raises(ValueError, match="at least one stream"):
        s.align([], 10)


def test_withdrawn_sessions_have_nothing_to_align() -> None:
    with pytest.raises(KeyError):
        load_session(FIXTURES / "withdrawn").align("pointer.move", 10)
