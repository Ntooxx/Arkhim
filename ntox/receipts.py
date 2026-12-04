"""Signed execution receipts.

Tamper-evident, not confidential: a canonical JSON payload plus an HMAC-SHA256
signature over that exact payload. Any changed byte invalidates the signature.
See specification section 5, "Signed Execution Receipt".
"""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Mapping

from .ast_gate import Violation


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def canonical_bytes(payload: Mapping[str, Any]) -> bytes:
    return json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")


@dataclass
class ExecutionReceipt:
    run_id: str
    task_id: str
    claimed_status: str
    confidence: float
    verdict: str
    outcome: int
    oracle_exit: int
    oracle_command: tuple[str, ...]
    file_hashes: dict[str, str]
    violations: list[Violation] = field(default_factory=list)
    created_at: str = field(default_factory=utc_now)
    latency_ms: int = 0
    tokens_est: int = 0
    oracle_stdout: str = ""
    oracle_stderr: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_payload(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["violations"] = [asdict(v) for v in self.violations]
        payload["oracle_command"] = list(self.oracle_command)
        return payload


@dataclass(frozen=True)
class SignedReceipt:
    payload: dict[str, Any]
    signature: str

    def to_dict(self) -> dict[str, Any]:
        return {"payload": self.payload, "signature": self.signature}


def sign(receipt: ExecutionReceipt, key: bytes) -> SignedReceipt:
    payload = receipt.to_payload()
    signature = hmac.new(key, canonical_bytes(payload), hashlib.sha256).hexdigest()
    return SignedReceipt(payload=payload, signature=signature)


def verify(signed: SignedReceipt, key: bytes) -> bool:
    expected = hmac.new(
        key, canonical_bytes(signed.payload), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, signed.signature)


def receipt_from_dict(data: Mapping[str, Any]) -> SignedReceipt:
    return SignedReceipt(
        payload=dict(data["payload"]), signature=str(data["signature"])
    )
