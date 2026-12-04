"""Docker-backed oracle sandbox.

Hardens the zero-dependency local runner: no network, dropped capabilities,
memory and CPU limits, read-only hidden tests, and a tmpfs scratch space.
The container executes the same oracle command as the local runner.
"""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

from .oracle import OracleResult


@dataclass(frozen=True)
class DockerConfig:
    image: str = "python:3.12-slim"
    memory: str = "512m"
    cpus: str = "1"
    pids_limit: int = 128
    tmpfs_size: str = "64m"


def _mount_path(path: Path) -> str:
    """Docker Desktop on Windows accepts forward slashes in bind mounts."""
    return str(path.resolve()).replace("\\", "/")


def _rewrite(arg: str) -> str:
    if arg == "_ntox_hidden":
        return "/oracle"
    if arg.startswith("_ntox_hidden/"):
        return "/oracle/" + arg[len("_ntox_hidden/") :]
    return arg


def _clip(value: str, limit: int = 20_000) -> str:
    return value if len(value) <= limit else value[:limit] + "\n... [truncated]"


class DockerRunner:
    """Runs hidden oracles inside a locked-down container."""

    def __init__(self, config: DockerConfig | None = None):
        self.config = config or DockerConfig()

    @staticmethod
    def available() -> bool:
        try:
            proc = subprocess.run(
                ["docker", "version", "--format", "{{.Server.Version}}"],
                capture_output=True,
                text=True,
                timeout=20,
                shell=False,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        return proc.returncode == 0

    def image_ready(self) -> bool:
        try:
            proc = subprocess.run(
                ["docker", "image", "inspect", self.config.image],
                capture_output=True,
                text=True,
                timeout=20,
                shell=False,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        return proc.returncode == 0

    def ensure_image(self) -> None:
        if not self.image_ready():
            subprocess.run(
                ["docker", "pull", self.config.image],
                check=True,
                timeout=900,
            )

    def run(
        self,
        command: Sequence[str],
        cwd: Path | str,
        hidden_dir: Path | str,
        timeout_s: int = 120,
    ) -> OracleResult:
        cmd = tuple(_rewrite(arg) for arg in command)
        docker_cmd = [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--memory",
            self.config.memory,
            "--cpus",
            self.config.cpus,
            "--pids-limit",
            str(self.config.pids_limit),
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--tmpfs",
            f"/tmp:rw,noexec,nosuid,size={self.config.tmpfs_size}",
            "-e",
            "PYTHONDONTWRITEBYTECODE=1",
            "-e",
            "PYTHONHASHSEED=0",
            "-v",
            f"{_mount_path(Path(cwd))}:/workspace",
            "-v",
            f"{_mount_path(Path(hidden_dir))}:/oracle:ro",
            "-w",
            "/workspace",
            self.config.image,
            *cmd,
        ]
        try:
            proc = subprocess.run(
                docker_cmd,
                capture_output=True,
                text=True,
                timeout=timeout_s + 60,
                shell=False,
                check=False,
            )
            return OracleResult(
                command=cmd,
                exit_code=proc.returncode,
                stdout=_clip(proc.stdout),
                stderr=_clip(proc.stderr),
                duration_ms=0,
            )
        except subprocess.TimeoutExpired as exc:
            return OracleResult(
                command=cmd,
                exit_code=124,
                stdout=_clip(exc.stdout) if isinstance(exc.stdout, str) else "",
                stderr=_clip(exc.stderr) if isinstance(exc.stderr, str) else "docker timeout",
                duration_ms=0,
                timed_out=True,
            )
        except OSError as exc:
            return OracleResult(
                command=cmd,
                exit_code=127,
                stdout="",
                stderr=f"docker unavailable: {exc}",
                duration_ms=0,
            )
