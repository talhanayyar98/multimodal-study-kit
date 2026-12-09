"""Members of a group, each recorded on their own device, on one timeline."""

from __future__ import annotations

import math
import os
import warnings
import zipfile
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pandas as pd

from . import _align
from ._align import Floats, Method
from ._loader import BundleError, Session, _names, load_session

__all__ = ["Group", "GroupError", "load_group", "load_groups"]

ClockChoice = Literal["auto", "reference", "wall"]

WALL_CLOCK = "wall-clock"
#: Comparisons are judged in windows of this length: only the quickest of each window is kept.
WINDOW_MS = 60_000.0
#: A drift is only estimated from comparisons that span at least this long.
MIN_DRIFT_SPAN_MS = 60_000.0
#: Quartz clocks drift by tens of ppm. Much more means something went wrong.
SUSPICIOUS_DRIFT_PPM = 500.0


class GroupError(BundleError):
    """The sessions don't make up one group: different groups or studies, or a repeated member."""


@dataclass(frozen=True)
class _Piece:
    """A stretch of one session in which ``reference = t + offset + drift * (t - start)``."""

    start: float
    source: str
    offset: float
    drift: float
    samples: int
    residual: float | None
    rtt: float | None

    def at(self, t: Floats) -> Floats:
        return t + self.offset + self.drift * (t - self.start)

    def inverse(self, reference: Floats) -> Floats:
        return (reference - self.offset + self.drift * self.start) / (1 + self.drift)


def _starts(manifest: Mapping[str, Any]) -> list[float]:
    """Where the session clock may jump against every other clock: reloads, sleep, clock changes."""
    starts = [float(s["t"]) for s in manifest["clock"]["segments"]]
    starts += [
        float(d["t"])
        for d in manifest["clock"]["discontinuities"]
        if d["kind"] in ("suspend", "wallclock-jump")
    ]
    return sorted(set(starts) | {0.0})


def _fit(start: float, source: str, t: Floats, reference: Floats, rtt: Floats | None) -> _Piece | None:
    """Fit ``reference - t`` as a line. None without any comparisons.

    A comparison is wrong by at most half its round trip (``rtt``), and a slow answer may have
    been slow on the way there or on the way back: that can't be told apart. So in each window
    only the comparisons nearly as quick as the quickest count, and the quicker ones count more.
    Windows keep a slow stretch of network from taking over, without leaving it out. Without
    round trips (wall clocks), every comparison counts the same.
    """
    if not len(t):
        return None
    keep = np.ones(len(t), dtype=bool)
    sigma = np.ones(len(t))
    if rtt is not None:
        _, window = np.unique(np.floor((t - start) / WINDOW_MS), return_inverse=True)
        quickest = np.full(int(np.max(window)) + 1, np.inf)
        np.minimum.at(quickest, window, rtt)
        keep = rtt <= 2 * quickest[window] + 1
        # Timer resolution keeps even a perfect exchange from being exact.
        sigma = rtt / 2 + 0.05
    x, y, weight = t[keep] - start, reference[keep] - t[keep], 1 / sigma[keep]
    drift, offset = 0.0, float(np.average(y, weights=weight**2))
    if len(x) >= 3 and float(np.max(x) - np.min(x)) >= MIN_DRIFT_SPAN_MS:
        line = np.polyfit(x, y, 1, w=weight)
        drift, offset = float(line[0]), float(line[1])
    residual = float(np.std(y - (offset + drift * x), ddof=1)) if len(x) > 1 else None
    return _Piece(
        start=start,
        source=source,
        offset=offset,
        drift=drift,
        samples=int(len(x)),
        residual=residual,
        rtt=None if rtt is None else float(np.median(rtt[keep])),
    )


class _Timeline:
    """How one session's clock relates to the reference clock, piece by piece."""

    def __init__(self, session: Session, choice: ClockChoice) -> None:
        manifest = session.manifest
        reference = manifest["clock"].get("reference")
        has_sync = reference is not None and "clock.sync" in session.streams
        if choice == "reference" and not has_sync:
            raise GroupError(
                f"{session.participant_id} didn't compare their clock with a reference clock; "
                'use clock="auto" or clock="wall"'
            )
        sync = session.streams["clock.sync"] if has_sync and choice != "wall" else None
        anchors = manifest["clock"]["anchors"]
        wall = (
            np.array([a["t"] for a in anchors], dtype=np.float64),
            np.array([a["wallClockMs"] for a in anchors], dtype=np.float64),
        )
        starts = _starts(manifest)
        self.pieces: list[_Piece] = []
        for i, start in enumerate(starts):
            end = starts[i + 1] if i + 1 < len(starts) else math.inf
            piece = None
            if sync is not None and reference is not None:
                t = sync["t"].to_numpy(dtype=np.float64)
                inside = (t >= start) & (t < end)
                piece = _fit(
                    start,
                    str(reference["name"]),
                    t[inside],
                    sync["reference"].to_numpy(dtype=np.float64)[inside],
                    sync["rtt"].to_numpy(dtype=np.float64)[inside],
                )
            if piece is None and choice == "reference":
                raise GroupError(
                    f"{session.participant_id} has no comparisons with the reference clock from "
                    f"{start:.0f} ms on; use clock=\"auto\" to fall back to the wall clock there"
                )
            if piece is None:
                inside = (wall[0] >= start) & (wall[0] < end)
                piece = _fit(start, WALL_CLOCK, wall[0][inside], wall[1][inside], None)
            if piece is None:
                piece = self._carried(start, manifest)
            if abs(piece.drift) * 1e6 > SUSPICIOUS_DRIFT_PPM:
                warnings.warn(
                    f"{session.participant_id}: the clock seems to drift by {piece.drift * 1e6:.0f} ppm "
                    f"from {piece.start:.0f} ms on; check group.clock",
                    stacklevel=4,
                )
            self.pieces.append(piece)
        self._starts = np.array([p.start for p in self.pieces], dtype=np.float64)
        # Where each piece starts on the reference clock. Never decreasing, so it can be searched.
        self._reference_starts = np.maximum.accumulate(
            np.array([p.at(np.array([p.start]))[0] for p in self.pieces], dtype=np.float64)
        )

    def _carried(self, start: float, manifest: Mapping[str, Any]) -> _Piece:
        """Nothing was measured here: carry the last piece on, or go by the start time."""
        if not self.pieces:
            return _Piece(start, WALL_CLOCK, _started_ms(manifest) - start, 0.0, 0, None, None)
        last = self.pieces[-1]
        offset = float(last.at(np.array([start]))[0]) - start
        return _Piece(start, last.source, offset, last.drift, 0, None, None)

    def to_reference(self, t: Floats) -> Floats:
        index = np.clip(np.searchsorted(self._starts, t, "right") - 1, 0, None)
        out = np.empty(len(t), dtype=np.float64)
        for i, piece in enumerate(self.pieces):
            mask = index == i
            out[mask] = piece.at(t[mask])
        return out

    def to_session(self, reference: Floats) -> Floats:
        index = np.clip(np.searchsorted(self._reference_starts, reference, "right") - 1, 0, None)
        out = np.empty(len(reference), dtype=np.float64)
        for i, piece in enumerate(self.pieces):
            mask = index == i
            out[mask] = piece.inverse(reference[mask])
        return out


def _started_ms(manifest: Mapping[str, Any]) -> float:
    return float(pd.Timestamp(manifest["session"]["startedAt"]).timestamp() * 1000)


class Group:
    """The members of one group, each with their own session, on one timeline.

    Group time ``t`` is in ms from the moment the first member started. Every table has a
    ``participant`` column. ``session_t`` is the member's own session time, where it helps.
    """

    def __init__(
        self, sessions: Iterable[Session], clock: ClockChoice = "auto"
    ) -> None:
        if clock not in ("auto", "reference", "wall"):
            raise ValueError(f"clock must be 'auto', 'reference' or 'wall', not {clock!r}")
        sessions = list(sessions)
        if not sessions:
            raise GroupError("no sessions")
        ids = {_group_id(s) for s in sessions}
        studies = {s.manifest["study"]["id"] for s in sessions}
        if len(ids) > 1:
            raise GroupError(f"the sessions belong to different groups: {', '.join(sorted(ids))}")
        if len(studies) > 1:
            raise GroupError(f"the sessions belong to different studies: {', '.join(sorted(studies))}")
        self.id: str = ids.pop()
        #: Participants who withdrew. Their sessions hold nothing to analyse.
        self.withdrawn: list[str] = sorted(s.participant_id for s in sessions if s.status == "withdrawn")
        taking_part = [s for s in sessions if s.status != "withdrawn"]
        for s in sessions:
            if s.status == "withdrawn":
                s.close()
        seen: set[str] = set()
        for s in taking_part:
            if s.participant_id in seen:
                raise GroupError(
                    f"{s.participant_id} took part more than once in group {self.id}; "
                    "load the sessions you want to analyse one by one with load_group([...])"
                )
            seen.add(s.participant_id)
        if not taking_part:
            raise GroupError(f"everyone in group {self.id} withdrew")

        self._timelines = {s.participant_id: _Timeline(s, clock) for s in taking_part}
        starts = {
            s.participant_id: float(self._timelines[s.participant_id].to_reference(np.zeros(1))[0])
            for s in taking_part
        }
        #: Members in the order they started: participant ID → session.
        self.members: dict[str, Session] = {
            s.participant_id: s for s in sorted(taking_part, key=lambda s: starts[s.participant_id])
        }
        #: Group time 0 on the reference clock (ms): when the first member started.
        self.start_ms: float = min(starts.values())

    @property
    def roles(self) -> dict[str, str | None]:
        """Each member's role, if the study gave roles."""
        return {p: s.manifest["group"].get("role") for p, s in self.members.items()}

    @property
    def clock(self) -> pd.DataFrame:
        """How each member's clock was put on the group's, one row per stretch between reloads.

        ``source`` is the reference clock (``time-server``), or ``wall-clock`` where there were no
        comparisons with it. ``offset_ms`` is the reference clock minus session time where the
        stretch starts, and ``drift_ppm`` how fast that changes. ``residual_ms`` is how far the
        comparisons that were used lie from the fitted line, and ``rtt_ms`` how long they took:
        the alignment is wrong by at most about half of that.
        """
        rows = [
            {
                "participant": participant,
                "start": piece.start,
                "source": piece.source,
                "offset_ms": piece.offset,
                "drift_ppm": piece.drift * 1e6,
                "samples": piece.samples,
                "residual_ms": piece.residual,
                "rtt_ms": piece.rtt,
            }
            for participant, timeline in self._timelines.items()
            for piece in timeline.pieces
        ]
        return pd.DataFrame(rows)

    def to_group_time(self, participant: str, t: Any) -> Floats:
        """A member's session times (ms) as group times (ms)."""
        timeline = self._timeline(participant)
        return timeline.to_reference(np.asarray(t, dtype=np.float64).reshape(-1)) - self.start_ms

    def to_session_time(self, participant: str, t: Any) -> Floats:
        """Group times (ms) as one member's session times (ms)."""
        timeline = self._timeline(participant)
        return timeline.to_session(np.asarray(t, dtype=np.float64).reshape(-1) + self.start_ms)

    def stream(self, name: str) -> pd.DataFrame:
        """One stream of every member who has it, in group time order.

        Columns: ``participant``, ``t`` (group time), ``session_t``, then the stream's own.
        """
        tables = [self._in_group_time(p, name) for p, s in self.members.items() if name in s.streams]
        if not tables:
            raise KeyError(f"no member has the stream {name!r}")
        return _stack(tables)

    @property
    def markers(self) -> pd.DataFrame:
        """Every member's task markers, in group time order."""
        tables = [
            self._in_group_time(p, "task.markers") for p, s in self.members.items() if "task.markers" in s.streams
        ]
        if not tables:
            return pd.DataFrame(columns=["participant", "t", "session_t", "name", "source", "data"])
        return _stack(tables)

    def marker_table(self, name: str) -> pd.DataFrame:
        """Every member's markers with this name: who, and one column per value in its data.

        The index is the marker's group time.
        """
        markers = self.markers
        found = markers[markers["name"] == name]
        if found.empty:
            have = ", ".join(map(repr, sorted(markers["name"].unique()))) or "none"
            raise KeyError(f"no marker named {name!r} (have: {have})")
        records = [data if isinstance(data, dict) else {} for data in found["data"]]
        table = pd.DataFrame(records, index=pd.Index(found["t"].to_numpy(), name="t"))
        table = table.rename(columns={"participant": "data.participant"})
        table.insert(0, "participant", found["participant"].to_numpy())
        return table

    def align(
        self,
        streams: str | Sequence[str],
        rate_hz: float,
        *,
        method: Method = "nearest",
        max_gap_ms: float | None = 100,
    ) -> pd.DataFrame:
        """Put every member's streams on one regular grid of group time.

        A long table: one row per member and moment, with ``participant``, ``t`` and one column
        per stream column (``face.headpose.yaw``). For one column per member, pivot it:
        ``g.align("face.headpose", 30).pivot(index="t", columns="participant")``. See
        :meth:`Session.align` for the arguments.
        """
        names = self._known(streams)
        end = max(
            (
                float(self.to_group_time(p, [info["stats"]["lastT"]])[0])
                for p, s in self.members.items()
                for info in s.manifest.get("streams", [])
                if info["stats"]["lastT"] is not None
            ),
            default=-1.0,
        )
        at = _align.grid(0, end, rate_hz)
        frames = []
        for participant, session in self.members.items():
            have = [n for n in names if n in session.streams]
            parts = session._sample(have, self.to_session_time(participant, at), method, max_gap_ms)
            frames.append(_align.join(parts, participant=np.full(len(at), participant), t=at))
        return pd.concat(frames, ignore_index=True)

    def epochs(
        self,
        marker: str,
        window: tuple[float, float],
        streams: str | Sequence[str],
        *,
        of: str | None = None,
        rate_hz: float | None = None,
        method: Method = "nearest",
        max_gap_ms: float | None = 100,
    ) -> pd.DataFrame:
        """Cut the same window from every member around each marker with this name.

        Answers "what was everyone doing when one of them did this?". Returns a long table:
        ``epoch``, ``participant`` (whose data the row is), ``time`` (ms from the marker), ``t``
        (group time), the marker's member and data (``marker.participant``, ``marker.answer``, …)
        and the streams' columns.

        Args:
            of: Only this member's markers. By default, every member's.
            window, rate_hz, method, max_gap_ms: See :meth:`Session.epochs`.
        """
        if not window[0] < window[1]:
            raise ValueError(f"window must be (start, end) with start before end, not {window}")
        table = self.marker_table(marker)
        if of is not None:
            self._timeline(of)
            table = table[table["participant"] == of]
            if table.empty:
                raise KeyError(f"{of} has no marker named {marker!r}")
        around = table.index.to_numpy(dtype=np.float64)
        names = self._known(streams)
        frames = []
        for participant, session in self.members.items():
            have = [n for n in names if n in session.streams]
            if rate_hz is None:
                tables = {n: self._in_group_time(participant, n).drop(columns=["participant", "session_t"]) for n in have}
                epoch, at, parts = _align.recorded(tables, around, window) if tables else _nothing()
                parts = {n: p.drop(columns="t") for n, p in parts.items()}
            else:
                times = _align.grid(*window, rate_hz)
                epoch = np.repeat(np.arange(len(around)), len(times))
                at = around[epoch] + np.tile(times, len(around))
                parts = session._sample(have, self.to_session_time(participant, at), method, max_gap_ms)
            data = {"marker": _align.take(table, epoch)}
            frames.append(
                _align.join(
                    data | parts,
                    epoch=epoch,
                    participant=np.full(len(epoch), participant),
                    time=at - around[epoch],
                    t=at,
                )
            )
        out = pd.concat(frames, ignore_index=True)
        return out.sort_values(["epoch", "participant", "t"], kind="stable", ignore_index=True)

    def close(self) -> None:
        for session in self.members.values():
            session.close()

    def __enter__(self) -> Group:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def __repr__(self) -> str:
        return f"Group(id={self.id!r}, members={list(self.members)}, withdrawn={self.withdrawn})"

    def _timeline(self, participant: str) -> _Timeline:
        try:
            return self._timelines[participant]
        except KeyError:
            raise KeyError(f"{participant!r} is not a member (members: {', '.join(self.members)})") from None

    def _known(self, streams: str | Sequence[str]) -> list[str]:
        names = _names(streams)
        for name in names:
            if not any(name in s.streams for s in self.members.values()):
                raise KeyError(f"no member has the stream {name!r}")
        return names

    def _in_group_time(self, participant: str, name: str) -> pd.DataFrame:
        table = self.members[participant].streams[name]
        t = table["t"].to_numpy(dtype=np.float64)
        out = table.drop(columns="t")
        out.insert(0, "session_t", t)
        out.insert(0, "t", self.to_group_time(participant, t))
        out.insert(0, "participant", participant)
        # Across a reload, the two clocks' estimates can disagree by a little: keep rows in order.
        return out.sort_values("t", kind="stable", ignore_index=True)


def _stack(tables: list[pd.DataFrame]) -> pd.DataFrame:
    return pd.concat(tables, ignore_index=True).sort_values("t", kind="stable", ignore_index=True)


def _nothing() -> tuple[_align.Rows, Floats, dict[str, pd.DataFrame]]:
    return np.zeros(0, dtype=np.intp), np.zeros(0, dtype=np.float64), {}


def _group_id(session: Session) -> str:
    group = session.manifest.get("group")
    if not group:
        raise GroupError(f"{session.path} isn't part of a group (its manifest has no group)")
    return str(group["id"])


def _bundles(folder: Path) -> Iterator[Path]:
    """Every session bundle directly inside a folder: subfolders and zips."""
    if (folder / "manifest.json").is_file():
        raise GroupError(f"{folder} is one session; pass the folder that holds the sessions")
    for path in sorted(folder.iterdir()):
        if (path.is_dir() and (path / "manifest.json").is_file()) or (
            path.suffix == ".zip" and zipfile.is_zipfile(path)
        ):
            yield path


def _open(paths: str | os.PathLike[str] | Sequence[str | os.PathLike[str]]) -> list[Session]:
    if isinstance(paths, (str, os.PathLike)):
        folder = Path(paths)
        if not folder.is_dir():
            raise GroupError(f"{folder} is not a folder; to name sessions one by one, pass a list")
        sessions = [load_session(p) for p in _bundles(folder)]
        grouped = [s for s in sessions if s.manifest.get("group")]
        for s in sessions:
            if not s.manifest.get("group"):
                s.close()
        return grouped
    return [load_session(p) for p in paths]


def load_groups(
    folder: str | os.PathLike[str], *, clock: ClockChoice = "auto"
) -> dict[str, Group]:
    """Every group in a folder of session bundles (folders or zips): group ID → :class:`Group`.

    Sessions without a group are left out.
    """
    sessions = _open(folder)
    groups: dict[str, Group] = {}
    try:
        by_id: dict[str, list[Session]] = {}
        for session in sessions:
            by_id.setdefault(_group_id(session), []).append(session)
        for gid, members in sorted(by_id.items()):
            groups[gid] = Group(members, clock)
    except Exception:
        for s in sessions:
            s.close()
        raise
    return groups


def load_group(
    paths: str | os.PathLike[str] | Sequence[str | os.PathLike[str]],
    *,
    group: str | None = None,
    clock: ClockChoice = "auto",
) -> Group:
    """Open the sessions of one group and put them on one timeline.

    Args:
        paths: The members' bundles (folders or zips), or a folder that holds them.
        group: Which group, if the folder holds several.
        clock: ``auto`` uses each member's comparisons with the reference clock where there are
            some, and their wall clock elsewhere. ``reference`` insists on the reference clock,
            ``wall`` uses wall clocks only (less accurate: they can be tens of ms off, or more).

    Raises:
        GroupError: the sessions don't make up one group, or the group isn't there.
    """
    sessions = _open(paths)
    try:
        if group is not None:
            keep = [s for s in sessions if _group_id(s) == group]
            if not keep:
                raise GroupError(f"no sessions of group {group!r}")
            for s in sessions:
                if s not in keep:
                    s.close()
            sessions = keep
        ids = sorted({_group_id(s) for s in sessions})
        if len(ids) > 1:
            raise GroupError(
                f"the sessions belong to {len(ids)} groups ({', '.join(ids)}): "
                "name one with group=..., or use load_groups"
            )
        return Group(sessions, clock)
    except Exception:
        for s in sessions:
            s.close()
        raise
