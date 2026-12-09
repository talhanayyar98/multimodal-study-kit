"""Load multimodal-study-kit session bundles into pandas DataFrames.

>>> from mmstudykit import load_session
>>> s = load_session("session_abc123.zip")       # doctest: +SKIP
>>> s.streams["pointer.move"]                    # doctest: +SKIP
>>> s.align("face.headpose", rate_hz=30)         # doctest: +SKIP
>>> s.epochs("trial", (-500, 3000), "face.headpose", rate_hz=30)  # doctest: +SKIP

Members of a group, each recorded on their own device, on one timeline:

>>> from mmstudykit import load_group
>>> g = load_group("sessions/", group="pair-07")  # doctest: +SKIP
>>> g.epochs("probe", (-30_000, 0), "keyboard.keystrokes")  # doctest: +SKIP
"""

from __future__ import annotations

from ._group import Group, GroupError, load_group, load_groups
from ._loader import BundleError, Session, Streams, UnsupportedSchemaError, load_session
from ._version import FORMAT, SUPPORTED_SCHEMA_MAJOR, __version__, is_supported_schema

__all__ = [
    "FORMAT",
    "SUPPORTED_SCHEMA_MAJOR",
    "BundleError",
    "Group",
    "GroupError",
    "Session",
    "Streams",
    "UnsupportedSchemaError",
    "__version__",
    "is_supported_schema",
    "load_group",
    "load_groups",
    "load_session",
]
