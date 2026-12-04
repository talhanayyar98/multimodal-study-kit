"""Put streams on one time grid, and cut windows around markers."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any, Literal

import numpy as np
import numpy.typing as npt
import pandas as pd

Method = Literal["nearest", "previous", "linear"]
Floats = npt.NDArray[np.float64]
Rows = npt.NDArray[np.intp]
"""Row numbers of a stream. -1: no row, so every column is missing."""


def stops(manifest: Mapping[str, Any]) -> Floats:
    """Session times at which recording stopped or went on: pauses and page reloads."""
    times: list[float] = []
    for pause in manifest["session"]["pauses"]:
        times += [pause["startT"], math.inf if pause["endT"] is None else pause["endT"]]
    for gap in manifest["clock"]["discontinuities"]:
        if gap["kind"] == "reload-gap":
            times += [gap["t"] - max(0.0, gap["magnitudeMs"]), gap["t"]]
    return np.sort(np.array(times, dtype=np.float64))


def grid(start: float, end: float, rate_hz: float) -> Floats:
    """Regular times from ``start`` to ``end`` that include 0."""
    if not rate_hz > 0:
        raise ValueError(f"rate_hz must be positive, not {rate_hz}")
    step = 1000 / rate_hz
    # The small tolerance keeps the last step when a division ends just short of it.
    first, last = math.ceil(start / step - 1e-9), math.floor(end / step + 1e-9)
    return np.arange(first, last + 1, dtype=np.float64) * step


def sample(
    stream: pd.DataFrame,
    at: Floats,
    stopped: Floats,
    numbers: Sequence[str],
    method: Method,
    max_gap_ms: float | None,
) -> pd.DataFrame:
    """The stream's values at the given times. ``numbers``: columns that can be interpolated."""
    if method not in ("nearest", "previous", "linear"):
        raise ValueError(f"method must be 'nearest', 'previous' or 'linear', not {method!r}")
    limit = math.inf if max_gap_ms is None else max_gap_ms
    t = stream["t"].to_numpy(dtype=np.float64)

    def distance(rows: Rows) -> Floats:
        """How far each row is from its time. Infinite if recording stopped in between."""
        out = np.full(len(at), np.inf)
        exists = (rows >= 0) & (rows < len(t))
        found, wanted = t[rows[exists]], at[exists]
        unbroken = np.searchsorted(stopped, found, "right") == np.searchsorted(stopped, wanted, "right")
        out[exists] = np.where(unbroken, np.abs(found - wanted), np.inf)
        return out

    before = np.searchsorted(t, at, "right") - 1
    to_before = distance(before)
    if method == "previous":
        return take(stream, np.where(np.isfinite(to_before) & (to_before <= limit), before, -1))

    after = np.searchsorted(t, at, "left")
    to_after = distance(after)
    closest = np.minimum(to_before, to_after)
    nearest = np.where(to_after < to_before, after, before)
    values = take(stream, np.where(np.isfinite(closest) & (closest <= limit), nearest, -1))
    if method == "linear":
        gap = to_before + to_after
        between = np.isfinite(gap) & (gap <= limit)
        weight = np.divide(to_before, gap, out=np.zeros(len(at)), where=between & (gap > 0))
        left = take(stream, np.where(between, before, -1))
        right = take(stream, np.where(between, after, -1))
        for column in numbers:
            values[column] = left[column] * (1 - weight) + right[column] * weight
    return values


def take(table: pd.DataFrame, rows: Rows) -> pd.DataFrame:
    """Rows by number, keeping every column's type. -1 gives a row of missing values."""
    return table.reset_index(drop=True).reindex(rows).reset_index(drop=True)


def recorded(
    streams: Mapping[str, pd.DataFrame], around: Floats, window: tuple[float, float]
) -> tuple[Rows, Floats, dict[str, pd.DataFrame]]:
    """The rows recorded within the window around each marker: marker numbers, times, columns."""
    epochs: list[Rows] = []
    times: list[Floats] = []
    rows: list[Rows] = []
    for table in streams.values():
        t = table["t"].to_numpy(dtype=np.float64)
        first = np.searchsorted(t, around + window[0], "left")
        last = np.searchsorted(t, around + window[1], "right")
        rows.append(np.concatenate([np.arange(a, b) for a, b in zip(first, last, strict=True)]))
        epochs.append(np.repeat(np.arange(len(around)), last - first))
        times.append(t[rows[-1]])
    epoch, at = np.concatenate(epochs), np.concatenate(times)
    source = np.repeat(np.arange(len(rows)), [len(r) for r in rows])
    row = np.concatenate(rows)
    order = np.lexsort((at, epoch))
    # Every row belongs to one stream. The other streams' columns are missing there.
    parts = {
        name: take(table, np.where(source == i, row, -1)[order])
        for i, (name, table) in enumerate(streams.items())
    }
    return epoch[order], at[order], parts


def join(parts: Mapping[str, pd.DataFrame], **columns: npt.NDArray[Any]) -> pd.DataFrame:
    """Side by side, with each column named after where it comes from: ``face.headpose.yaw``."""
    named = [part.add_prefix(f"{name}.") for name, part in parts.items()]
    return pd.concat([pd.DataFrame(columns), *named], axis=1)
