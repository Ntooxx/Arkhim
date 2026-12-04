"""Unit tests for ntox.research_gate."""

import ssl
from urllib.error import HTTPError, URLError
from unittest.mock import patch

import pytest

from ntox.research_gate import (
    ResearchClaim,
    ResearchSubmission,
    ResearchSubmissionError,
    default_content_checker,
    default_url_checker,
    evaluate_research_submission,
    parse_research_submission,
)


def test_pass_when_facts_verified_and_adversarial_query_run():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="LabelInn costs $24.90/mo",
                kind="fact",
                source_url="https://example.com/labelinn",
                verified_in_session=True,
            ),
            ResearchClaim(
                statement="Estimated server cost is negligible",
                kind="estimate",
            ),
        ],
        adversarial_queries=["BarTender alternative pricing"],
        contradicting_evidence_found=True,
    )
    res = evaluate_research_submission(sub)
    assert res.status == "PASS"
    assert res.violations == []


def test_fail_unverified_fact_without_source():
    sub = ResearchSubmission(
        verdict="GO",
        claims=[
            ResearchClaim(
                statement="Zero competitors exist",
                kind="fact",
                source_url=None,
                verified_in_session=False,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(sub)
    assert res.status == "FAIL_UNVERIFIED"
    assert len(res.violations) == 1


def test_fail_no_falsification_query():
    sub = ResearchSubmission(
        verdict="GO",
        claims=[
            ResearchClaim(
                statement="Market size is growing",
                kind="estimate",
            )
        ],
        adversarial_queries=[],
    )
    res = evaluate_research_submission(sub)
    assert res.status == "FAIL_NO_FALSIFICATION"


def test_fail_fake_hope_when_contradicting_evidence_ignored():
    sub = ResearchSubmission(
        verdict="GO",
        claims=[
            ResearchClaim(
                statement="Competitor X is free",
                kind="fact",
                source_url="https://example.com/x",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["X free alternative"],
        contradicting_evidence_found=True,
    )
    res = evaluate_research_submission(sub)
    assert res.status == "FAIL_FAKE_HOPE"


def test_fail_dead_source_url_when_verify_urls_enabled():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="Invented competitor",
                kind="fact",
                source_url="https://example.invalid/404",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(
        sub, verify_urls=True, url_checker=lambda _url: False
    )
    assert res.status == "FAIL_UNVERIFIED"
    assert "DEAD_SOURCE_URL[0]" in res.violations[0]


def test_pass_live_source_url_when_verify_urls_enabled():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="Real competitor",
                kind="fact",
                source_url="https://example.com/pricing",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(
        sub, verify_urls=True, url_checker=lambda _url: True
    )
    assert res.status == "PASS"


def test_wide_open_with_contradicting_evidence_fails_fake_hope():
    sub = ResearchSubmission(
        verdict="WIDE_OPEN",
        adversarial_queries=["free competitor"],
        contradicting_evidence_found=True,
    )
    res = evaluate_research_submission(sub)
    assert res.status == "FAIL_FAKE_HOPE"


def test_fail_dead_source_url_when_verify_urls_enabled():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="Invented competitor",
                kind="fact",
                source_url="https://example.invalid/404",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(
        sub, verify_urls=True, url_checker=lambda _url: False
    )
    assert res.status == "FAIL_UNVERIFIED"
    assert "DEAD_SOURCE_URL[0]" in res.violations[0]


def test_pass_live_source_url_when_verify_urls_enabled():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="Real competitor",
                kind="fact",
                source_url="https://example.com/pricing",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(
        sub, verify_urls=True, url_checker=lambda _url: True
    )
    assert res.status == "PASS"


def test_parse_research_submission_round_trip():
    sub = parse_research_submission(
        {
            "verdict": "NO_GO",
            "claims": [
                {
                    "statement": "Competitor X is free",
                    "kind": "fact",
                    "source_url": "https://example.com/x",
                    "verified_in_session": True,
                },
                {"statement": "Server cost is small", "kind": "estimate"},
            ],
            "adversarial_queries": ["X pricing"],
            "contradicting_evidence_found": True,
        }
    )
    assert sub.verdict == "NO_GO"
    assert sub.claims[0].verified_in_session is True
    assert sub.claims[1].source_url is None
    assert evaluate_research_submission(sub).status == "PASS"


def test_parse_research_submission_rejects_untyped_claim():
    with pytest.raises(ResearchSubmissionError):
        parse_research_submission(
            {"verdict": "GO", "claims": [{"statement": "x", "kind": "rumor"}]}
        )


def test_default_url_checker_falls_back_to_get_after_head_404():
    calls = []

    class Response:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def fake_urlopen(req, timeout=5.0):
        calls.append(req.get_method())
        if req.get_method() == "HEAD":
            raise HTTPError(req.full_url, 404, "not found", None, None)
        return Response()

    with patch("ntox.research_gate.urlopen", side_effect=fake_urlopen):
        assert default_url_checker("https://example.com/page") is True
    assert calls == ["HEAD", "GET"]


def test_default_url_checker_accepts_local_tls_trust_failure():
    def fake_urlopen(req, timeout=5.0):
        raise URLError(ssl.SSLCertVerificationError("unable to verify certificate"))

    with patch("ntox.research_gate.urlopen", side_effect=fake_urlopen):
        assert default_url_checker("https://example.com/page") is True


def test_default_url_checker_does_not_treat_timeout_as_dead():
    def fake_urlopen(req, timeout=5.0):
        raise URLError(TimeoutError("read operation timed out"))

    with patch("ntox.research_gate.urlopen", side_effect=fake_urlopen):
        assert default_url_checker("https://example.com/page") is True


def test_content_checker_matches_numbers_and_keywords():
    page = "<html><body><h1>Pricing</h1><p>Pro plan costs $24.90/mo with REST API and webhooks.</p></body></html>"
    with patch("ntox.research_gate._fetch_page", return_value=page):
        assert default_content_checker(
            "https://example.com/pricing",
            "The Pro plan costs $24.90/mo with REST API",
        )


def test_content_checker_rejects_unrelated_page():
    page = "<html><body><p>Welcome to our blog about gardening.</p></body></html>"
    with patch("ntox.research_gate._fetch_page", return_value=page):
        assert not default_content_checker(
            "https://example.com/pricing",
            "The Pro plan costs $24.90/mo with REST API",
        )


def test_evaluate_content_mismatch_fails_unverified():
    sub = ResearchSubmission(
        verdict="NO_GO",
        claims=[
            ResearchClaim(
                statement="Invented competitor price",
                kind="fact",
                source_url="https://example.com/page",
                verified_in_session=True,
            )
        ],
        adversarial_queries=["competitor check"],
    )
    res = evaluate_research_submission(
        sub,
        verify_urls=True,
        url_checker=lambda _url: True,
        verify_content=True,
        content_checker=lambda _url, _statement: False,
    )
    assert res.status == "FAIL_UNVERIFIED"
    assert "UNVERIFIED_CONTENT[0]" in res.violations[0]
