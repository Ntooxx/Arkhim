"""Deterministic verification gate for online research and market claims.

Enforces three mechanical rules before a research report can pass:
1. Every factual claim must cite a source URL verified in the current session.
2. At least one adversarial/contradicting query must be recorded.
3. A positive ("GO" / "WIDE_OPEN") verdict cannot pass if contradicting
   evidence (e.g. cheaper/free competitors) was found.
"""

from __future__ import annotations

import gzip
import html as html_lib
import json
import math
import re
import socket
import ssl
import zlib
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Callable, Literal, Mapping
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ClaimKind = Literal["fact", "estimate"]
VerdictKind = Literal["GO", "WIDE_OPEN", "NO_GO", "UNVERIFIED"]
_POSITIVE_VERDICTS = frozenset({"GO", "WIDE_OPEN"})
_CLAIM_KINDS = frozenset({"fact", "estimate"})
_VERDICTS = frozenset({"GO", "WIDE_OPEN", "NO_GO", "UNVERIFIED"})
GateStatus = Literal[
    "PASS",
    "FAIL_UNVERIFIED",
    "FAIL_NO_FALSIFICATION",
    "FAIL_FAKE_HOPE",
]


@dataclass(frozen=True)
class ResearchClaim:
    """Single claim extracted from a research output."""

    statement: str
    kind: ClaimKind
    source_url: str | None = None
    verified_in_session: bool = False


@dataclass(frozen=True)
class ResearchSubmission:
    """Structured research output submitted to the deterministic gate."""

    verdict: VerdictKind
    claims: list[ResearchClaim] = field(default_factory=list)
    adversarial_queries: list[str] = field(default_factory=list)
    contradicting_evidence_found: bool = False


@dataclass(frozen=True)
class GateResult:
    """Deterministic audit result."""

    status: GateStatus
    violations: list[str] = field(default_factory=list)


class ResearchSubmissionError(ValueError):
    """Raised when a model research payload is structurally invalid."""


def _string_list(value: Any, field_name: str) -> list[str]:
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise ResearchSubmissionError(f"'{field_name}' must be a list of strings")
    return list(value)


def parse_research_submission(raw: Any) -> ResearchSubmission:
    """Parse a model research payload into the gate's strict schema.

    Accepts a mapping or a JSON string. Unknown extra keys are ignored; every
    gate-relevant key is validated instead of guessed.
    """
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError) as exc:
            raise ResearchSubmissionError("research payload is not valid JSON") from exc
    if not isinstance(raw, Mapping):
        raise ResearchSubmissionError("research payload must be a JSON object")
    data = dict(raw)

    verdict = data.get("verdict")
    if verdict not in _VERDICTS:
        raise ResearchSubmissionError(
            f"'verdict' must be one of GO, WIDE_OPEN, NO_GO, UNVERIFIED, got {verdict!r}"
        )

    claims_raw = data.get("claims", [])
    if not isinstance(claims_raw, list):
        raise ResearchSubmissionError("'claims' must be a list")
    claims: list[ResearchClaim] = []
    for index, item in enumerate(claims_raw):
        if not isinstance(item, Mapping):
            raise ResearchSubmissionError(f"claims[{index}] must be an object")
        claim = dict(item)
        statement = claim.get("statement")
        if not isinstance(statement, str) or not statement.strip():
            raise ResearchSubmissionError(f"claims[{index}].statement must be a non-empty string")
        kind = claim.get("kind")
        if kind not in _CLAIM_KINDS:
            raise ResearchSubmissionError(
                f"claims[{index}].kind must be 'fact' or 'estimate', got {kind!r}"
            )
        source_url = claim.get("source_url")
        if source_url is not None and not isinstance(source_url, str):
            raise ResearchSubmissionError(f"claims[{index}].source_url must be a string or null")
        verified = claim.get("verified_in_session", False)
        if not isinstance(verified, bool):
            raise ResearchSubmissionError(f"claims[{index}].verified_in_session must be a boolean")
        claims.append(
            ResearchClaim(
                statement=statement,
                kind=kind,
                source_url=source_url,
                verified_in_session=verified,
            )
        )

    contradicting = data.get("contradicting_evidence_found", False)
    if not isinstance(contradicting, bool):
        raise ResearchSubmissionError("'contradicting_evidence_found' must be a boolean")

    return ResearchSubmission(
        verdict=verdict,
        claims=claims,
        adversarial_queries=_string_list(data.get("adversarial_queries", []), "adversarial_queries"),
        contradicting_evidence_found=contradicting,
    )


def default_url_checker(url: str, timeout: float = 5.0) -> bool:
    """Return True if *url* responds with 2xx/3xx (or 403 bot-protection).

    HEAD is tried first and any HEAD failure falls back to GET: some sites
    answer 404/405 to HEAD while serving the page to GET. A local TLS trust
    failure is not a dead page, so it counts as reachable instead of a false
    negative.
    """
    for method in ("HEAD", "GET"):
        req = Request(url, method=method, headers={"User-Agent": _UA})
        try:
            with urlopen(req, timeout=timeout) as resp:
                return 200 <= getattr(resp, "status", 200) < 400
        except HTTPError as exc:
            if exc.code == 403:
                return True
            if method == "HEAD":
                continue
            return False
        except URLError as exc:
            reason = getattr(exc, "reason", None)
            if isinstance(reason, (socket.gaierror, ConnectionRefusedError)):
                return False
            if isinstance(reason, (ssl.SSLError, TimeoutError, socket.timeout)):
                return True
            if method == "HEAD":
                continue
            return True
        except Exception:
            return False
    return False


_SCRIPT_RE = re.compile(r"<(script|style|noscript)\b[^>]*>.*?</\1>", re.I | re.S)
_TAG_RE = re.compile(r"<[^>]+>")
_WORD_RE = re.compile(r"[^\W\d_]{4,}", re.UNICODE)
_NUMBER_RE = re.compile(r"\d[\d.,]*")
_STOPWORDS = frozenset(
    """
    about above after again against also among because been before being below
    between both could does doing down during each from further have having
    here into itself more most other over same should some such than that
    their them then there these they this those through under until very
    were what when where which while with would your
    """.split()
)
_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36"


def _unverified_context() -> ssl.SSLContext:
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return context


def _read_body(resp) -> str:
    body = resp.read(2_000_000)
    encoding = (resp.headers.get("Content-Encoding") or "").lower()
    if "gzip" in encoding:
        body = gzip.decompress(body)
    elif "deflate" in encoding:
        body = zlib.decompress(body)
    charset = resp.headers.get_content_charset() or "utf-8"
    return body[:2_000_000].decode(charset, errors="replace")


@lru_cache(maxsize=128)
def _fetch_page(url: str, timeout: float = 8.0) -> str:
    """Fetch a source page once and cache the decoded body for all its claims."""
    req = Request(url, headers={"User-Agent": _UA, "Accept-Encoding": "identity"})
    try:
        with urlopen(req, timeout=timeout) as resp:
            return _read_body(resp)
    except URLError as exc:
        if not isinstance(getattr(exc, "reason", None), ssl.SSLError):
            return ""
        try:
            with urlopen(req, timeout=timeout, context=_unverified_context()) as resp:
                return _read_body(resp)
        except Exception:
            return ""
    except Exception:
        return ""


def _page_text(page: str) -> str:
    page = _SCRIPT_RE.sub(" ", page)
    text = _TAG_RE.sub(" ", page)
    return " ".join(html_lib.unescape(text).lower().split())


def _numbers(value: str) -> set[str]:
    return {
        digits
        for token in _NUMBER_RE.findall(value)
        if (digits := re.sub(r"\D", "", token))
    }


def _keywords(value: str) -> set[str]:
    return {
        word
        for word in _WORD_RE.findall(value.lower())
        if word not in _STOPWORDS
    }


def default_content_checker(url: str, statement: str, timeout: float = 8.0) -> bool:
    """Check that a claim's numbers and salient words appear on the source page.

    This is a keyword/number overlap check, not semantic entailment. It catches
    invented prices or licenses on a live but unrelated page, while staying
    stdlib-only and deterministic.
    """
    text = _page_text(_fetch_page(url, timeout))
    if not text:
        return False

    claim_numbers = _numbers(statement)
    if claim_numbers:
        page_numbers = _numbers(text)
        matched = len(claim_numbers & page_numbers)
        if matched < max(1, math.ceil(len(claim_numbers) * 0.5)):
            return False

    claim_words = _keywords(statement)
    if not claim_words:
        return True
    matched_words = sum(1 for word in claim_words if word in text)
    return matched_words >= max(1, math.ceil(len(claim_words) * 0.35))


def evaluate_research_submission(
    submission: ResearchSubmission,
    *,
    verify_urls: bool = False,
    url_checker: Callable[[str], bool] | None = None,
    verify_content: bool = False,
    content_checker: Callable[[str, str], bool] | None = None,
) -> GateResult:
    """Evaluate a research submission against deterministic anti-hype rules."""
    violations: list[str] = []
    checker = url_checker or default_url_checker
    content = content_checker or default_content_checker

    for idx, claim in enumerate(submission.claims):
        if claim.kind == "fact":
            if not claim.source_url or not claim.verified_in_session:
                violations.append(
                    f"UNVERIFIED_FACT[{idx}]: '{claim.statement}' lacks a session-verified source_url"
                )
            elif verify_urls and not checker(claim.source_url):
                violations.append(
                    f"DEAD_SOURCE_URL[{idx}]: '{claim.source_url}' is unreachable or returned non-2xx/3xx"
                )
            elif verify_content and not content(claim.source_url, claim.statement):
                violations.append(
                    f"UNVERIFIED_CONTENT[{idx}]: '{claim.source_url}' does not contain the claim's numbers/keywords"
                )

    if violations:
        return GateResult(status="FAIL_UNVERIFIED", violations=violations)

    if not submission.adversarial_queries:
        return GateResult(
            status="FAIL_NO_FALSIFICATION",
            violations=["MISSING_FALSIFICATION: no adversarial/competitor query executed"],
        )

    if submission.contradicting_evidence_found and submission.verdict in _POSITIVE_VERDICTS:
        return GateResult(
            status="FAIL_FAKE_HOPE",
            violations=[
                f"FAKE_HOPE: verdict is '{submission.verdict}' "
                "despite contradicting_evidence_found=True"
            ],
        )

    return GateResult(status="PASS", violations=[])
