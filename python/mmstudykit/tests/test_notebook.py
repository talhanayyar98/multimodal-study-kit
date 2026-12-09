"""The notebook in notebooks/, run from top to bottom as Colab would, on the example recordings.

It downloads the examples from wherever `EXAMPLES` points: here the repository's own copies, so the
test needs no network. The install cell does nothing, since the package is installed.
"""

from __future__ import annotations

import io
import json
import math
import zipfile
from pathlib import Path
from typing import Any

import pytest

nbformat = pytest.importorskip("nbformat", reason='pip install -e ".[dev]" runs the notebook')
nbclient = pytest.importorskip("nbclient")
pytest.importorskip("matplotlib")
pytest.importorskip("ipykernel")

ROOT = Path(__file__).resolve().parents[3]
NOTEBOOK = ROOT / "notebooks" / "analyse-a-recording.ipynb"
EXAMPLES = ROOT / "examples" / "data"


def run(folder: Path, **values: str) -> Any:
    """Runs the notebook in `folder`, with `values` set right after its parameters cell."""
    notebook = nbformat.read(NOTEBOOK, as_version=4)
    at = next(i for i, c in enumerate(notebook.cells) if "parameters" in c.metadata.get("tags", []))
    given = {"EXAMPLES": repr(EXAMPLES.as_uri() + "/"), **values}
    lines = [f"{name} = {value}" for name, value in given.items()]
    notebook.cells.insert(at + 1, nbformat.v4.new_code_cell("\n".join(lines)))
    nbclient.NotebookClient(
        notebook, timeout=120, kernel_name="python3", resources={"metadata": {"path": str(folder)}}
    ).execute()
    return notebook


def text(notebook: Any) -> str:
    """Everything the cells printed or showed as text."""
    parts = []
    for cell in notebook.cells:
        for output in cell.get("outputs", []):
            parts.append(output.get("text", ""))
            parts.append(output.get("data", {}).get("text/plain", ""))
    return "\n".join(parts)


def charts(notebook: Any) -> int:
    return sum(
        "image/png" in output.get("data", {})
        for cell in notebook.cells
        for output in cell.get("outputs", [])
    )


def test_the_notebook_is_saved_without_outputs() -> None:
    notebook = nbformat.read(NOTEBOOK, as_version=4)
    nbformat.validate(notebook)
    for cell in notebook.cells:
        if cell.cell_type == "code":
            assert cell.outputs == [] and cell.execution_count is None


def test_it_runs_on_the_examples(tmp_path: Path) -> None:
    notebook = run(tmp_path)
    out = text(notebook)
    assert "P01: completed" in out
    assert "No camera data: this participant didn't allow the camera." in out
    assert "Group pair-1: P02, P03" in out
    assert "time-server" in out
    assert charts(notebook) == 2  # One person on a timeline, then the group.
    # Downloaded where the notebook runs, and only once.
    assert sorted(p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*.zip")) == [
        "examples/pair-1/P02.zip",
        "examples/pair-1/P03.zip",
        "examples/reading.zip",
    ]


def with_a_face(source: Path, target: Path) -> Path:
    """The example, as if the participant had allowed the camera: head turns and blinks."""
    times = [2000 + i * 1000 / 15 for i in range(15 * 60)]
    streams = {
        "face.headpose": (
            ["yaw", "pitch"],
            [[20 * math.sin(t / 3000), 5 * math.cos(t / 2000)] for t in times],
        ),
        "face.blendshapes": (
            ["eye_blink_left", "eye_blink_right"],
            [[1.0 if i % 60 < 3 else 0.05] * 2 for i in range(len(times))],
        ),
    }
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(target, "w") as zout:
        for item in zin.infolist():
            data = zin.read(item)
            folder = item.filename.split("/")[0]
            if item.filename.endswith("manifest.json"):
                manifest = json.loads(data)
                manifest["consent"]["decisions"]["face"] = "granted"
                for name, (columns, _) in streams.items():
                    manifest["streams"].append(
                        {
                            "name": name,
                            "sensor": "face",
                            "kind": "samples",
                            "format": "csv",
                            "file": f"streams/{name}.csv",
                            "nominalRateHz": 15,
                            "timestampSource": "test",
                            "columns": [
                                {"name": c, "type": "number", "unit": None, "description": c}
                                for c in ["t", *columns]
                            ],
                            "stats": {
                                "count": len(times),
                                "firstT": times[0],
                                "lastT": times[-1],
                                "intervalMs": 1000 / 15,
                            },
                        }
                    )
                data = json.dumps(manifest).encode()
            zout.writestr(item, data)
        for name, (columns, rows) in streams.items():
            csv = io.StringIO()
            csv.write(",".join(["t", *columns]) + "\n")
            for t, row in zip(times, rows):
                csv.write(",".join(f"{v:.4f}" for v in [t, *row]) + "\n")
            zout.writestr(f"{folder}/streams/{name}.csv", csv.getvalue())
    return target


def test_it_shows_the_camera_data_of_a_recording_that_has_it(tmp_path: Path) -> None:
    mine = with_a_face(EXAMPLES / "reading.zip", tmp_path / "mine.zip")
    notebook = run(tmp_path, mine=repr([str(mine)]))
    out = text(notebook)
    assert "P01: completed" in out
    assert "No camera data" not in out
    assert "'face': 'granted'" in out
    assert charts(notebook) == 3
    # One recording of their own isn't a group: the group is still the example.
    assert "Group pair-1: P02, P03" in out
