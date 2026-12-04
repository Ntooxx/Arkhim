"""Contract Manifest parsing and strict validation.

Free-form prose is discarded: only a valid JSON object with the required
fields is accepted. See specification section 4.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from pathlib import PurePosixPath
from typing import Any, Mapping

UUID4_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
VALID_STATUSES = frozenset({"COMPLETE", "BLOCKED", "PARTIAL"})


class ManifestError(ValueError):
    """Raised when a contract manifest is missing, malformed, or out of range."""


@dataclass(frozen=True)
class Manifest:
    run_id: str
    claimed_status: str
    confidence: float
    modified_files: tuple[str, ...] = ()
    blockers: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _strip_code_fence(text: str) -> str:
    lines = text.strip().splitlines()
    if lines and lines[0].strip().startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines).strip()


def _string_list(value: Any, field: str) -> tuple[str, ...]:
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise ManifestError(f"'{field}' must be a list of strings")
    return tuple(value)


def is_safe_relative_path(item: str) -> bool:
    """Accept only relative paths that stay inside the run directory."""
    candidate = item.replace("\\", "/")
    return bool(
        candidate
        and not candidate.startswith("/")
        and not re.match(r"^[A-Za-z]:", candidate)
        and not any(part == ".." for part in PurePosixPath(candidate).parts)
    )


def _modified_files(value: Any) -> tuple[str, ...]:
    paths = _string_list(value, "modified_files")
    for item in paths:
        if not is_safe_relative_path(item):
            raise ManifestError(f"'modified_files' entry escapes the run directory: {item!r}")
    return paths


def parse_manifest(raw: Any) -> Manifest:
    """Parse a manifest from a JSON string, mapping, or fail loudly.

    A model's prose summary is not a manifest. If the payload cannot be
    decoded into a valid manifest object, ManifestError is raised.
    """
    if isinstance(raw, Mapping):
        data: Any = dict(raw)
    elif isinstance(raw, str):
        try:
            data = json.loads(_strip_code_fence(raw))
        except (ValueError, TypeError) as exc:
            raise ManifestError("manifest is not valid JSON; prose summaries are discarded") from exc
    else:
        raise ManifestError("manifest must be a JSON object or JSON string")

    if not isinstance(data, dict):
        raise ManifestError("manifest must decode to a JSON object")

    run_id = data.get("run_id")
    if not isinstance(run_id, str) or not UUID4_RE.match(run_id):
        raise ManifestError("'run_id' must be a UUID v4 string")

    status = data.get("claimed_status")
    if status not in VALID_STATUSES:
        raise ManifestError(
            "'claimed_status' must be one of COMPLETE, BLOCKED, PARTIAL"
        )

    confidence = data.get("confidence")
    if isinstance(confidence, bool) or not isinstance(confidence, (int, float)):
        raise ManifestError("'confidence' must be a number in [0, 1]")
    confidence = float(confidence)
    if not 0.0 <= confidence <= 1.0:
        raise ManifestError("'confidence' must be in [0, 1]")

    modified = _modified_files(data.get("modified_files", []))
    blockers = _string_list(data.get("blockers", []), "blockers")

    return Manifest(
        run_id=run_id,
        claimed_status=status,
        confidence=confidence,
        modified_files=modified,
        blockers=blockers,
    )
