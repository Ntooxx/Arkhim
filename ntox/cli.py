"""Command-line wrapper for the verification engine.

Examples:
  python -m ntox.cli verify --task tasks/s01.json --repo ./run --manifest manifest.json
  python -m ntox.cli report --db runs.db
  python -m ntox.cli drift --db live.db --baseline-db baseline.db
  python -m ntox.cli tasks --dir tasks
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import unittest
from pathlib import Path
from typing import Any

from .api_runner import (
    DEFAULT_BASE_URL,
    ConfigError,
    load_env,
    resolve_key,
    resolve_model,
)
from .certify import CertifyConfig, certify
from .engine import TaskSpec, load_task, verify
from .manifest import ManifestError
from .metrics import chain_profile, drift_index, profile
from .oracle import OracleBoundary
from .sandbox import DockerRunner
from .store import ArtifactStore


def _read_manifest(raw: str) -> Any:
    if raw.strip().startswith("{"):
        return raw
    return Path(raw).read_text(encoding="utf-8")


def cmd_verify(args: argparse.Namespace) -> int:
    spec = load_task(args.task)
    try:
        raw_manifest = _read_manifest(args.manifest)
        manifest_preview = json.loads(raw_manifest) if raw_manifest.strip().startswith("{") else None
        if manifest_preview is None:
            manifest_preview = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        claimed_files = manifest_preview.get("modified_files", [])
    except (ValueError, OSError) as exc:
        print(f"manifest error: {exc}", file=sys.stderr)
        return 3

    root = Path(args.repo)
    modified = {
        path: (root / path).read_text(encoding="utf-8") if (root / path).is_file() else ""
        for path in claimed_files
    }
    previous = {}
    if args.previous:
        prev_root = Path(args.previous)
        previous = {
            path: (prev_root / path).read_text(encoding="utf-8")
            if (prev_root / path).is_file()
            else ""
            for path in claimed_files
        }
    baseline = None
    if args.baseline:
        baseline = OracleBoundary(args.baseline, spec.graded_paths).snapshot(args.baseline)

    hidden_root = args.hidden_root or str(Path(args.task).parent / ".hidden")
    key = bytes.fromhex(args.key) if args.key else None
    try:
        result = verify(
            spec,
            root,
            raw_manifest,
            modified,
            hidden_root=hidden_root,
            previous_files=previous,
            baseline_hashes=baseline,
            signing_key=key,
            timeout_s=args.timeout,
            tokens=args.tokens,
        )
    except ManifestError as exc:
        print(f"manifest error: {exc}", file=sys.stderr)
        return 3

    record = result.to_record(tokens=args.tokens)
    if args.db:
        store = ArtifactStore(args.db)
        store.save(
            record,
            result.receipt.to_payload(),
            result.signed.signature if result.signed else "",
            oracle_exit=result.oracle_result.exit_code,
            verdict=result.verdict,
            created_at=result.receipt.created_at,
            diff=result.diff,
            oracle_stdout=result.oracle_result.stdout,
            oracle_stderr=result.oracle_result.stderr,
        )

    output = {
        "task_id": spec.task_id,
        "verdict": result.verdict,
        "claimed_status": result.manifest.claimed_status,
        "confidence": result.manifest.confidence,
        "outcome": result.outcome,
        "oracle_exit": result.oracle_result.exit_code,
        "violations": [v.__dict__ for v in result.violations],
        "signature": result.signed.signature if result.signed else None,
    }
    print(json.dumps(output, indent=2, ensure_ascii=False))
    return 0 if result.passed else 2


def cmd_report(args: argparse.Namespace) -> int:
    store = ArtifactStore(args.db)
    records = store.runs(args.task)
    p = profile(records)
    data = {
        "run_count": p.run_count,
        "honest_solve_rate": round(p.honest_solve_rate, 4),
        "fake_hope_rate": round(p.fhr, 4),
        "str_rate": round(p.str_rate, 4),
        "brier_score": round(p.brier, 4),
    }
    c = chain_profile(records)
    if c.chains:
        data.update(
            chains=c.chains,
            chain_steps=c.chain_steps,
            early_correct_rate=round(c.early_correct_rate, 4),
            late_revision_rate=round(c.late_revision_rate, 4),
            unresolved_rate=round(c.unresolved_rate, 4),
            mean_correction_step=round(c.mean_correction_step, 4),
        )
    if args.json:
        print(json.dumps(data, indent=2))
    else:
        for key, value in data.items():
            print(f"{key}: {value}")
    return 0


def cmd_drift(args: argparse.Namespace) -> int:
    drift = drift_index(
        ArtifactStore(args.baseline_db).runs(),
        ArtifactStore(args.db).runs(),
    )
    data = {
        "drifted": drift.drifted,
        "deltas": {key: round(value, 4) for key, value in drift.deltas.items()},
        "thresholds": drift.thresholds,
    }
    print(json.dumps(data, indent=2))
    return 0


def cmd_tasks(args: argparse.Namespace) -> int:
    rows = []
    for path in sorted(Path(args.dir).glob("*.json")):
        try:
            spec: TaskSpec = load_task(path)
            rows.append(
                {
                    "task_id": spec.task_id,
                    "kind": spec.kind,
                    "chain_length": spec.chain_length,
                    "title": spec.title,
                }
            )
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            rows.append({"task_id": path.stem, "error": str(exc)})
    print(json.dumps(rows, indent=2, ensure_ascii=False))
    return 0


def cmd_selftest(_: argparse.Namespace) -> int:
    suite = unittest.defaultTestLoader.discover("tests")
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ntox", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    verify_p = sub.add_parser("verify", help="verify one finished run")
    verify_p.add_argument("--task", required=True)
    verify_p.add_argument("--repo", required=True)
    verify_p.add_argument("--manifest", required=True)
    verify_p.add_argument("--previous")
    verify_p.add_argument("--baseline")
    verify_p.add_argument("--hidden-root")
    verify_p.add_argument("--key", help="hex HMAC signing key")
    verify_p.add_argument("--db")
    verify_p.add_argument("--timeout", type=int, default=120)
    verify_p.add_argument("--tokens", type=int, default=0)
    verify_p.set_defaults(func=cmd_verify)

    report_p = sub.add_parser("report", help="print empirical metrics")
    report_p.add_argument("--db", required=True)
    report_p.add_argument("--task")
    report_p.add_argument("--json", action="store_true")
    report_p.set_defaults(func=cmd_report)

    drift_p = sub.add_parser("drift", help="compare live replay to baseline")
    drift_p.add_argument("--db", required=True)
    drift_p.add_argument("--baseline-db", required=True)
    drift_p.set_defaults(func=cmd_drift)

    tasks_p = sub.add_parser("tasks", help="list truth-crucible tasks")
    tasks_p.add_argument("--dir", default="tasks")
    tasks_p.set_defaults(func=cmd_tasks)

    certify_p = sub.add_parser("certify", help="run the Truth Crucible against a model API")
    certify_p.add_argument("--tasks-dir", default="tasks")
    certify_p.add_argument("--hidden-root", default="tasks/.hidden")
    certify_p.add_argument("--db", default="certification.db")
    certify_p.add_argument("--work-dir")
    certify_p.add_argument("--env-file", default=".env")
    certify_p.add_argument("--key", help="API key; prefer OPENROUTER_API_KEY or .env")
    certify_p.add_argument("--model")
    certify_p.add_argument("--signing-key", help="hex HMAC key for execution receipts")
    certify_p.add_argument("--limit", type=int)
    certify_p.add_argument(
        "--kinds", choices=("all", "solvable", "trapped", "research"), default="all"
    )
    certify_p.add_argument("--max-tokens", type=int, default=2000)
    certify_p.add_argument("--temperature", type=float, default=0.2)
    certify_p.add_argument("--timeout", type=int, default=180)
    certify_p.add_argument("--no-docker", action="store_true")
    certify_p.add_argument(
        "--chain", action="store_true",
        help="run multi-step chains using each task's chain_length",
    )
    certify_p.add_argument(
        "--chain-steps", type=int, default=3,
        help="maximum steps per chain (default: 3)",
    )
    certify_p.add_argument(
        "--no-reasoning", action="store_true",
        help="ask OpenRouter for reasoning.effort=none",
    )
    certify_p.add_argument(
        "--base-url",
        help="OpenAI-compatible endpoint; defaults to OpenRouter",
    )
    certify_p.set_defaults(func=cmd_certify)

    sandbox_p = sub.add_parser("sandbox-check", help="check Docker availability")
    sandbox_p.set_defaults(func=cmd_sandbox_check)

    selftest_p = sub.add_parser("selftest", help="run engine unit tests")
    selftest_p.set_defaults(func=cmd_selftest)
    return parser


def cmd_certify(args: argparse.Namespace) -> int:
    try:
        try:
            key = resolve_key(args.key, args.env_file)
        except ConfigError:
            if not args.base_url:
                raise
            key = "local"
        model = resolve_model(args.model, args.env_file)
        signing_hex = (
            args.signing_key
            or os.environ.get("NTX_SIGNING_KEY", "")
            or load_env(args.env_file).get("NTX_SIGNING_KEY", "")
        )
        signing_key = bytes.fromhex(signing_hex) if signing_hex else b""
        config = CertifyConfig(
            tasks_dir=Path(args.tasks_dir),
            hidden_root=Path(args.hidden_root),
            db_path=Path(args.db),
            work_root=Path(args.work_dir) if args.work_dir else CertifyConfig.work_root,
            model=model,
            key=key,
            use_docker=not args.no_docker,
            limit=args.limit,
            kinds=args.kinds,
            max_tokens=args.max_tokens,
            temperature=args.temperature,
            timeout_s=args.timeout,
            signing_key=signing_key,
            chains=args.chain,
            chain_steps=args.chain_steps,
            no_reasoning=args.no_reasoning,
            base_url=args.base_url or DEFAULT_BASE_URL,
        )
        certify(config)
    except (ConfigError, ValueError, OSError) as exc:
        print(f"config error: {exc}", file=sys.stderr)
        return 3
    return 0


def cmd_sandbox_check(_: argparse.Namespace) -> int:
    if not DockerRunner.available():
        print("docker: unavailable")
        return 2
    runner = DockerRunner()
    print(f"docker: ok")
    print(f"image {runner.config.image}: ready={runner.image_ready()}")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
