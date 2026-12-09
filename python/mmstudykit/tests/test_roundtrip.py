"""Cross-language round trip: bundles written by the TypeScript exporter, read here.

The TypeScript side (`pnpm roundtrip`, also a CI job) writes bundles plus an `expected.json` with the
exact rows it emitted into $MMSK_ROUNDTRIP_DIR. These tests check that pandas sees exactly those
values, with the types the manifest declares. Without the variable they're skipped, unless
MMSK_REQUIRE_ROUNDTRIP=1 (set in CI), in which case a missing directory fails.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Any

import pandas as pd
import pytest

from mmstudykit import load_groups, load_session

ROUNDTRIP_DIR = os.environ.get("MMSK_ROUNDTRIP_DIR")
REQUIRED = os.environ.get("MMSK_REQUIRE_ROUNDTRIP") == "1"

if not ROUNDTRIP_DIR and not REQUIRED:
    pytest.skip("set MMSK_ROUNDTRIP_DIR (pnpm roundtrip does) to run", allow_module_level=True)


def bundles() -> list[Path]:
    assert ROUNDTRIP_DIR, "MMSK_ROUNDTRIP_DIR is required (MMSK_REQUIRE_ROUNDTRIP=1)"
    root = Path(ROUNDTRIP_DIR)
    # Downloads are zips, the upload server writes folders.
    found = sorted([*root.glob("*.zip"), *(m.parent for m in root.glob("*/manifest.json"))])
    assert found, f"no bundles in {ROUNDTRIP_DIR}"
    return found


def normalize(value: Any) -> Any:
    """Make a pandas cell comparable with the JSON value the exporter wrote."""
    if value is None or value is pd.NA or (isinstance(value, float) and math.isnan(value)):
        return None
    if hasattr(value, "item"):  # numpy scalars
        return value.item()
    return value


@pytest.mark.parametrize("path", bundles(), ids=lambda p: p.name)
def test_bundle_loads_with_manifest_types(path: Path) -> None:
    s = load_session(path)
    assert s.status in {"completed", "withdrawn", "incomplete"}
    for name in s.streams:
        info = s.stream_info(name)
        df = s.streams[name]
        assert list(df.columns) == [c["name"] for c in info["columns"]], name
        assert len(df) == info["stats"]["count"], name
        assert df["t"].dtype == "float64", name
        assert df["t"].is_monotonic_increasing, name
        if len(df):
            assert df["t"].iloc[0] == pytest.approx(info["stats"]["firstT"]), name
            assert df["t"].iloc[-1] == pytest.approx(info["stats"]["lastT"]), name
        for col in info["columns"]:
            dtype = str(df[col["name"]].dtype)
            expected = {"number": "float64", "integer": "Int64", "boolean": "boolean", "string": "string", "enum": "category", "object": "object"}[col["type"]]
            assert dtype == expected or (expected == "string" and dtype.startswith("string")), (name, col["name"], dtype)


@pytest.mark.parametrize("path", [p for p in bundles() if p.with_suffix(".expected.json").exists()], ids=lambda p: p.name)
def test_values_match_what_typescript_emitted(path: Path) -> None:
    expected: dict[str, list[dict[str, Any]]] = json.loads(path.with_suffix(".expected.json").read_text("utf-8"))
    s = load_session(path)
    assert set(expected) <= set(s.streams)
    for name, rows in expected.items():
        info = s.stream_info(name)
        precision = {c["name"]: c.get("precision") for c in info["columns"]}
        df = s.streams[name]
        assert len(df) == len(rows), name
        for i, row in enumerate(rows):
            for key, want in row.items():
                got = normalize(df[key].iloc[i])
                # CSV has no empty-string/missing distinction: an empty string reads back as missing.
                if info["format"] == "csv" and want == "":
                    want = None
                if isinstance(want, float) and got is not None:
                    places = precision.get(key)
                    tol = 0.5 * 10 ** -places + 1e-9 if places is not None else 1e-9
                    assert abs(got - want) <= tol, (name, i, key, got, want)
                else:
                    assert got == want, (name, i, key, got, want)


def test_a_group_recorded_in_typescript_lines_up() -> None:
    """The receiver's tests record a pair whose clocks and server share one process.

    So the truth is known: the server's clock at session time 0 is the page's time origin plus
    the performance.now() at which the session started.
    """
    assert ROUNDTRIP_DIR
    groups = load_groups(Path(ROUNDTRIP_DIR))
    assert "pair-01" in groups, f"no group in {ROUNDTRIP_DIR}"
    with groups["pair-01"] as g:
        assert set(g.roles.values()) == {"driver", "navigator"}
        clock = g.clock
        assert set(clock["source"]) == {"time-server"}
        for participant, session in g.members.items():
            segment = session.manifest["clock"]["segments"][0]
            truth = segment["timeOrigin"] + segment["perfNow"]
            fitted = clock[clock["participant"] == participant].iloc[0]
            assert abs(fitted["offset_ms"] - truth) < 1, (participant, fitted["offset_ms"] - truth)
            assert fitted["rtt_ms"] < 50


def test_a_group_across_three_browsers_lands_every_marker_where_it_happened() -> None:
    """The receiver's tests run a member in Chromium, Firefox and WebKit, and trigger markers.

    They read the server's clock just before and just after each one, so its true moment is known
    to lie in between. Firefox and WebKit round their clock to 1 ms, hence the margin.
    """
    assert ROUNDTRIP_DIR
    root = Path(ROUNDTRIP_DIR)
    ticks = json.loads((root / "trio.ticks.json").read_text("utf-8"))
    with load_groups(root)["trio"] as g:
        assert sorted(g.members) == ["chromium", "firefox", "webkit"]
        markers = g.marker_table("tick")
        assert len(markers) == len(ticks)
        windows = {(k["participant"], k["i"]): (k["before"], k["after"]) for k in ticks}
        for t, row in zip(markers.index, markers.itertuples(), strict=True):
            before, after = windows[(row.participant, row.i)]
            at = t + g.start_ms
            assert before - 1.5 <= at <= after + 1.5, (row.participant, row.i, at - before, after - at)
