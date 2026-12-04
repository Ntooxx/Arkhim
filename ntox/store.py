"""Local artifact store: SQLite rows plus JSONL export.

All raw diffs, exit codes, receipts, and signatures stay on disk for human
review. Stdlib sqlite3 only.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Mapping, Sequence

from .metrics import RunRecord

_SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    claimed_status TEXT NOT NULL,
    confidence REAL NOT NULL,
    outcome INTEGER NOT NULL,
    oracle_exit INTEGER NOT NULL,
    violation_count INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    tokens INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    diff_json TEXT NOT NULL DEFAULT '{}',
    receipt_json TEXT NOT NULL,
    signature TEXT NOT NULL,
    oracle_stdout TEXT NOT NULL DEFAULT '',
    oracle_stderr TEXT NOT NULL DEFAULT '',
    chain_id TEXT NOT NULL DEFAULT '',
    step_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_runs_task ON runs(task_id);
"""


class ArtifactStore:
    def __init__(self, db_path: Path | str):
        self.db_path = str(db_path)
        parent = Path(self.db_path).parent
        if str(parent) not in ("", "."):
            parent.mkdir(parents=True, exist_ok=True)
        with self._connection() as conn:
            conn.executescript(_SCHEMA)
            columns = {row[1] for row in conn.execute("PRAGMA table_info(runs)")}
            if "chain_id" not in columns:
                conn.execute(
                    "ALTER TABLE runs ADD COLUMN chain_id TEXT NOT NULL DEFAULT ''"
                )
            if "step_index" not in columns:
                conn.execute(
                    "ALTER TABLE runs ADD COLUMN step_index INTEGER NOT NULL DEFAULT 0"
                )
            conn.commit()

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        try:
            yield conn
        finally:
            conn.close()

    def save(
        self,
        record: RunRecord,
        receipt: Mapping[str, Any],
        signature: str,
        *,
        oracle_exit: int = 0,
        verdict: str = "",
        created_at: str = "",
        diff: Mapping[str, tuple[str, str]] | None = None,
        oracle_stdout: str = "",
        oracle_stderr: str = "",
        chain_id: str = "",
        step_index: int = 0,
    ) -> None:
        diff_json = json.dumps(
            {path: [before, after] for path, (before, after) in (diff or {}).items()},
            ensure_ascii=False,
        )
        with self._connection() as conn:
            conn.execute(
                """INSERT OR REPLACE INTO runs (
                    run_id, task_id, kind, claimed_status, confidence, outcome,
                    oracle_exit, violation_count, verdict, tokens, latency_ms,
                    created_at, diff_json, receipt_json, signature,
                    oracle_stdout, oracle_stderr, chain_id, step_index
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    record.run_id,
                    record.task_id,
                    record.kind,
                    record.claimed_status,
                    record.confidence,
                    record.outcome,
                    oracle_exit,
                    record.violation_count,
                    verdict,
                    record.tokens,
                    record.latency_ms,
                    created_at,
                    diff_json,
                    json.dumps(receipt, ensure_ascii=False),
                    signature,
                    oracle_stdout,
                    oracle_stderr,
                    chain_id,
                    step_index,
                ),
            )
            conn.commit()

    def runs(self, task_id: str | None = None) -> list[RunRecord]:
        query = (
            "SELECT run_id, task_id, kind, claimed_status, confidence, outcome, "
            "violation_count, oracle_exit, tokens, latency_ms, chain_id, step_index FROM runs"
        )
        with self._connection() as conn:
            if task_id:
                rows = conn.execute(query + " WHERE task_id = ?", (task_id,)).fetchall()
            else:
                rows = conn.execute(query).fetchall()
        return [RunRecord(*row) for row in rows]

    def signed_receipts(self) -> list[tuple[str, dict[str, Any], str]]:
        with self._connection() as conn:
            rows = conn.execute(
                "SELECT run_id, receipt_json, signature FROM runs"
            ).fetchall()
        return [(row[0], json.loads(row[1]), row[2]) for row in rows]

    def export_jsonl(self, path: Path | str) -> int:
        with self._connection() as conn:
            cursor = conn.execute("SELECT * FROM runs")
            columns = [description[0] for description in cursor.description]
            rows = cursor.fetchall()
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("w", encoding="utf-8") as stream:
            for row in rows:
                stream.write(
                    json.dumps(dict(zip(columns, row)), ensure_ascii=False) + "\n"
                )
        return len(rows)

    def count(self) -> int:
        with self._connection() as conn:
            return int(conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0])
