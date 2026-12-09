"""load_group on simulated members whose clocks relate to the reference clock in known ways."""

from __future__ import annotations

import json
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from mmstudykit import Group, GroupError, load_group, load_groups

FIXTURES = Path(__file__).resolve().parents[3] / "spec" / "fixtures"
#: The reference clock when the first member starts.
START = 1_794_736_800_000.0
MINUTE = 60_000.0


@dataclass
class Clock:
    """How a member's session time t relates to the reference clock, segment by segment.

    In each segment, ``reference = t + offset + drift * (t - start)``.
    """

    segments: list[tuple[float, float, float]]
    #: How far the device's wall clock is off from the reference clock.
    wall_error: float = 0.0

    def _index(self, t: float) -> int:
        return max(i for i, (start, _, _) in enumerate(self.segments) if start <= t)

    def reference(self, t: float) -> float:
        start, offset, drift = self.segments[self._index(t)]
        return t + offset + drift * (t - start)

    def session(self, reference: float) -> float:
        for start, offset, drift in reversed(self.segments):
            t = (reference - offset + drift * start) / (1 + drift)
            if t >= start:
                return t
        raise ValueError(reference)


@dataclass
class Member:
    participant: str
    clock: Clock
    duration: float
    role: str | None = None
    group: str = "pair-01"
    study: str = "pairs"
    status: str = "completed"
    sync: bool = True
    #: Session times where a reload left a gap, and how long it lasted.
    gaps: dict[float, float] = field(default_factory=dict)
    #: (reference time, name, data)
    markers: list[tuple[float, str, dict[str, Any]]] = field(default_factory=list)


def column(name: str, type: str, unit: str | None = None) -> dict[str, Any]:
    return {"name": name, "type": type, "unit": unit, "description": name}


def write(folder: Path, m: Member, rng: np.random.Generator) -> Path:
    """A bundle as the browser would write it for this member."""
    clock = m.clock
    starts = [s for s, _, _ in clock.segments]

    def recording(t: float) -> bool:
        return all(not (start - m.gaps.get(start, 0) <= t < start) for start in starts[1:])

    times = [t for t in np.arange(0, m.duration, 100.0) if recording(t)]
    # The pointer's x is the reference time, so the answer is known wherever it's looked up.
    pointer = "t,x\n" + "".join(f"{t:.3f},{clock.reference(t) - START:.3f}\n" for t in times)

    sync = "t,reference,rtt\n"
    bursts = sorted({*starts, *(t for t in np.arange(0, m.duration, 30_000.0) if recording(t))})
    for burst in bursts:
        sent = burst
        for _ in range(8 if burst in starts else 3):
            rtt = 2 + rng.exponential(3)
            # The server reads its clock somewhere during the exchange: which part, nobody knows.
            reference = clock.reference(sent + rng.uniform(0, rtt))
            sync += f"{sent + rtt / 2:.3f},{reference:.3f},{rtt:.3f}\n"
            sent += rtt + 1

    markers = "".join(
        json.dumps({"t": round(clock.session(r), 3), "name": n, "source": "api", "data": d}) + "\n"
        for r, n, d in m.markers
    )
    anchors = [
        {
            "segment": max(i for i, s in enumerate(starts) if s <= t),
            "t": t,
            "wallClockMs": round(clock.reference(t) + clock.wall_error),
            "perfNow": 1000 + t,
        }
        for t in np.arange(0, m.duration, 10_000.0)
        if recording(t)
    ]

    manifest = json.loads((FIXTURES / "minimal" / "manifest.json").read_text())
    manifest["study"] = {"id": m.study}
    manifest["session"].update(
        id=f"s-{m.participant}", participantId=m.participant, status=m.status
    )
    manifest["group"] = {"id": m.group, **({"role": m.role} if m.role else {})}
    manifest["clock"]["segments"] = [
        {
            "index": i,
            "reason": "reload-resume" if i else "start",
            "t": s,
            "wallClockMs": round(clock.reference(s) + clock.wall_error),
            "timeOrigin": 0,
            "perfNow": 50,
        }
        for i, s in enumerate(starts)
    ]
    manifest["clock"]["anchors"] = anchors
    manifest["clock"]["discontinuities"] = [
        {"t": s, "kind": "reload-gap", "magnitudeMs": m.gaps.get(s, 0)} for s in starts[1:]
    ]
    files = {
        "pointer.move": ("csv", [column("t", "number", "ms"), column("x", "number")], pointer),
        "task.markers": (
            "jsonl",
            [column("t", "number", "ms"), column("name", "string"), column("source", "string"), column("data", "object")],
            markers,
        ),
    }
    if m.sync:
        manifest["clock"]["reference"] = {"name": "time-server", "intervalMs": 30_000}
        files["clock.sync"] = (
            "csv",
            [column("t", "number", "ms"), column("reference", "number", "ms"), column("rtt", "number", "ms")],
            sync,
        )
    if m.status == "withdrawn":
        files = {}
    path = folder / f"session_s-{m.participant}"
    (path / "streams").mkdir(parents=True)
    manifest["streams"] = []
    for name, (format, columns, text) in files.items():
        file = f"streams/{name}.{format}"
        last = times[-1] if name == "pointer.move" else None
        manifest["streams"].append(
            {"name": name, "format": format, "file": file, "columns": columns, "stats": {"lastT": last}}
        )
        (path / file).write_text(text)
    (path / "manifest.json").write_text(json.dumps(manifest))
    return path


BEEPS = [START + 7_000 + i * 97_000 for i in range(12)]


def pair(**b: Any) -> list[Member]:
    """A starts first. B starts 5 s later, drifts by 80 ppm, and reloads after 10 minutes."""
    beeps = [(r, "beep", {"n": i}) for i, r in enumerate(BEEPS)]
    a = Member("A", Clock([(0.0, START, 0.0)]), 20 * MINUTE, role="driver", markers=beeps)
    seg0 = (0.0, START + 5_000, 80e-6)
    # The reload took 2,037 ms, but the browser could only tell 2,000 from the wall clock.
    end0 = 10 * MINUTE
    true_resume = Clock([seg0]).reference(end0) + 2_037
    seg1 = (end0 + 2_000, true_resume - (end0 + 2_000), 80e-6)
    options: dict[str, Any] = {
        "role": "navigator",
        "markers": beeps[1:],
        "gaps": {end0 + 2_000: 2_000},
        **b,
    }
    return [a, Member("B", Clock([seg0, seg1], **options.pop("clock", {})), 20 * MINUTE, **options)]


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    return tmp_path


def build(folder: Path, members: list[Member], seed: int = 7) -> list[Path]:
    rng = np.random.default_rng(seed)
    return [write(folder, m, rng) for m in members]


def test_members_line_up_to_within_a_millisecond(folder: Path) -> None:
    with load_group(build(folder, pair())) as g:
        assert g.id == "pair-01"
        assert list(g.members) == ["A", "B"]
        assert g.roles == {"A": "driver", "B": "navigator"}
        assert g.start_ms == pytest.approx(START, abs=1)
        beeps = g.marker_table("beep")
        for participant in "AB":
            mine = beeps[beeps["participant"] == participant]
            want = np.array([BEEPS[n] - START for n in mine["n"]])
            np.testing.assert_allclose(mine.index.to_numpy(dtype=float), want, atol=1)

        clock = g.clock
        assert list(clock["source"]) == ["time-server"] * 3
        b = clock[clock["participant"] == "B"]
        np.testing.assert_allclose(b["drift_ppm"], [80, 80], atol=2)
        assert (clock["rtt_ms"] < 5).all()


def test_every_row_lands_where_it_happened(folder: Path) -> None:
    with load_group(build(folder, pair())) as g:
        pointer = g.stream("pointer.move")
        assert list(pointer.columns) == ["participant", "t", "session_t", "x"]
        assert pointer["t"].is_monotonic_increasing
        np.testing.assert_allclose(pointer["t"], pointer["x"], atol=1)


def test_align_puts_everyone_on_one_grid(folder: Path) -> None:
    with load_group(build(folder, pair())) as g:
        table = g.align("pointer.move", rate_hz=10, method="linear", max_gap_ms=200)
        assert list(table.columns) == ["participant", "t", "pointer.move.x"]
        for participant, rows in table.groupby("participant"):
            got = rows.dropna()
            np.testing.assert_allclose(got["pointer.move.x"], got["t"], atol=1)
        b = table[table["participant"] == "B"].set_index("t")["pointer.move.x"]
        # B starts 5 s after A, and nothing is made up for the time of the reload.
        assert b.loc[:4_900].isna().all()
        assert b.loc[5_100:6_000].notna().all()
        reload = Clock(pair()[1].clock.segments).reference(10 * MINUTE) - START
        assert b.loc[reload + 200 : reload + 1_800].isna().all()
        wide = table.pivot(index="t", columns="participant", values="pointer.move.x")
        assert list(wide.columns) == ["A", "B"]


def test_epochs_cut_the_same_moment_from_everyone(folder: Path) -> None:
    with load_group(build(folder, pair())) as g:
        epochs = g.epochs(
            "beep", (-1_000, 1_000), "pointer.move", of="A", rate_hz=10, method="linear"
        )
        assert list(epochs.columns[:5]) == ["epoch", "participant", "time", "t", "marker.participant"]
        assert set(epochs["marker.participant"]) == {"A"}
        assert epochs["epoch"].nunique() == len(BEEPS)
        assert set(epochs["participant"]) == {"A", "B"}
        got = epochs.dropna(subset=["pointer.move.x"])
        np.testing.assert_allclose(got["pointer.move.x"], got["t"], atol=1)
        # B started 5 s in, 2 s before the first beep: nothing of B before that.
        early = g.epochs("beep", (-2_500, 0), "pointer.move", of="A", rate_hz=10, method="linear")
        b = early[(early["epoch"] == 0) & (early["participant"] == "B")].set_index("t")
        assert b.loc[:4_900, "pointer.move.x"].isna().all()
        assert b.loc[5_100:, "pointer.move.x"].notna().all()

        recorded = g.epochs("beep", (-1_000, 1_000), "pointer.move")
        assert recorded["epoch"].nunique() == 2 * len(BEEPS) - 1
        assert recorded["time"].between(-1_000, 1_000).all()
        np.testing.assert_allclose(recorded["pointer.move.x"], recorded["t"], atol=1)


def test_without_a_reference_clock_the_wall_clock_is_used(folder: Path) -> None:
    members = pair(sync=False, clock={"wall_error": 25.0})
    members[0].sync = False
    with load_group(build(folder, members)) as g:
        assert set(g.clock["source"]) == {"wall-clock"}
        beeps = g.marker_table("beep")
        late = beeps[beeps["participant"] == "B"].index.to_numpy(dtype=float)
        want = np.array([r - START for r in BEEPS[1:]])
        # Exactly as wrong as B's wall clock was.
        np.testing.assert_allclose(late - want, 25, atol=1)
    shutil.rmtree(folder)
    folder.mkdir()
    with pytest.raises(GroupError, match="reference clock"):
        load_group(build(folder, members), clock="reference")


def test_wall_clocks_can_be_chosen(folder: Path) -> None:
    with load_group(build(folder, pair()), clock="wall") as g:
        assert set(g.clock["source"]) == {"wall-clock"}


def test_a_folder_of_several_groups(folder: Path) -> None:
    build(folder, [*pair(), Member("C", Clock([(0.0, START, 0.0)]), MINUTE, group="pair-02")])
    shutil.make_archive(str(folder / "session_s-C"), "zip", folder, "session_s-C")
    shutil.rmtree(folder / "session_s-C")
    with pytest.raises(GroupError, match="2 groups"):
        load_group(folder)
    with load_group(folder, group="pair-02") as g:
        assert list(g.members) == ["C"]
    groups = load_groups(folder)
    assert list(groups) == ["pair-01", "pair-02"]
    for g in groups.values():
        g.close()


def test_withdrawn_members_are_left_out(folder: Path) -> None:
    members = pair()
    members[1].status = "withdrawn"
    with load_group(build(folder, members)) as g:
        assert list(g.members) == ["A"]
        assert g.withdrawn == ["B"]


@pytest.mark.parametrize(
    ("change", "error"),
    [
        ({"group": "pair-09"}, "different groups"),
        ({"study": "other"}, "different studies"),
        ({"participant": "A"}, "more than once"),
    ],
)
def test_sessions_that_dont_make_one_group(folder: Path, change: dict[str, Any], error: str) -> None:
    members = pair()
    for key, value in change.items():
        setattr(members[1], key, value)
    paths = build(folder / "x", members[:1]) + build(folder / "y", members[1:])
    with pytest.raises(GroupError, match=error):
        Group([load_session_of(p) for p in paths])


def load_session_of(path: Path) -> Any:
    from mmstudykit import load_session

    return load_session(path)


def test_mistakes_are_explained(folder: Path) -> None:
    paths = build(folder, pair())
    with load_group(paths) as g:
        with pytest.raises(KeyError, match="no member has the stream"):
            g.stream("face.headpose")
        with pytest.raises(KeyError, match="not a member"):
            g.epochs("beep", (0, 1), "pointer.move", of="Z")
        with pytest.raises(KeyError, match="no marker named 'boop'"):
            g.marker_table("boop")
    with pytest.raises(GroupError, match="one session"):
        load_group(paths[0])
    alone = FIXTURES / "minimal"
    with pytest.raises(GroupError, match="isn't part of a group"):
        load_group([alone])
