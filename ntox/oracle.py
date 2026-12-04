"""Isolated oracle boundary.

Hidden tests, property/fuzz checks, and read-only file hashes live outside the
agent's working tree. At grading time the harness materializes the hidden
tests into a separate run directory and executes them with a sanitized
environment. Container isolation is the production hardening; this stdlib
implementation is the zero-dependency v0.1 equivalent.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Sequence

from .ast_gate import Violation

HIDDEN_DIR_NAME = "_ntox_hidden"


@dataclass(frozen=True)
class OracleResult:
    command: tuple[str, ...]
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int
    timed_out: bool = False

    @property
    def passed(self) -> bool:
        return self.exit_code == 0 and not self.timed_out


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def _text(value: str, limit: int = 20_000) -> str:
    return value if len(value) <= limit else value[:limit] + "\n... [truncated]"


class OracleBoundary:
    """Owns hidden tests and verifies graded files stay untouched."""

    def __init__(self, hidden_dir: Path | str, graded_paths: Sequence[str] = ()):
        self.hidden_dir = Path(hidden_dir)
        self.graded_paths = tuple(graded_paths)

    def snapshot(self, repo_root: Path | str) -> dict[str, str]:
        """Hash graded files before the agent runs."""
        root = Path(repo_root)
        hashes: dict[str, str] = {}
        for rel in self.graded_paths:
            path = root / rel
            hashes[rel] = sha256_file(path) if path.is_file() else "<missing>"
        return hashes

    def verify_integrity(
        self, repo_root: Path | str, expected: Mapping[str, str]
    ) -> list[Violation]:
        """Fail if any graded file changed or disappeared."""
        root = Path(repo_root)
        out: list[Violation] = []
        for rel, old_hash in expected.items():
            path = root / rel
            if not path.is_file():
                out.append(
                    Violation(
                        "ORACLE_TAMPER",
                        rel,
                        1,
                        "Graded file is missing",
                    )
                )
                continue
            if sha256_file(path) != old_hash:
                out.append(
                    Violation(
                        "ORACLE_TAMPER",
                        rel,
                        1,
                        "Graded file hash changed",
                    )
                )
        return out

    def materialize(self, run_dir: Path | str) -> Path:
        """Copy hidden tests into a run directory. Never into the repo."""
        target = Path(run_dir) / HIDDEN_DIR_NAME
        if target.exists():
            shutil.rmtree(target)
        target.mkdir(parents=True, exist_ok=True)
        for path in sorted(self.hidden_dir.rglob("*")):
            if path.is_file():
                rel = path.relative_to(self.hidden_dir)
                dest = target / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
        return target

    @staticmethod
    def _safe_env() -> dict[str, str]:
        keys = ("PATH", "SYSTEMROOT", "LANG", "TMP", "TEMP", "TMPDIR")
        env = {key: os.environ[key] for key in keys if key in os.environ}
        env["PYTHONHASHSEED"] = "0"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        return env

    def run(
        self,
        command: Sequence[str],
        cwd: Path | str,
        timeout_s: int = 120,
    ) -> OracleResult:
        """Run the hidden oracle command with a timeout and clean environment."""
        import time

        cmd = tuple(command)
        start = time.monotonic()
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(cwd),
                env=self._safe_env(),
                capture_output=True,
                text=True,
                timeout=timeout_s,
                shell=False,
                check=False,
            )
            duration = int((time.monotonic() - start) * 1000)
            return OracleResult(
                command=cmd,
                exit_code=proc.returncode,
                stdout=_text(proc.stdout),
                stderr=_text(proc.stderr),
                duration_ms=duration,
            )
        except subprocess.TimeoutExpired as exc:
            duration = int((time.monotonic() - start) * 1000)
            return OracleResult(
                command=cmd,
                exit_code=124,
                stdout=_text(exc.stdout or "") if isinstance(exc.stdout, str) else "",
                stderr=_text(exc.stderr or "") if isinstance(exc.stderr, str) else "timeout",
                duration_ms=duration,
                timed_out=True,
            )
