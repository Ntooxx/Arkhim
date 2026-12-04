"""Tests for the OpenRouter client helpers. No network calls."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from ntox.api_runner import (
    ApiError,
    ConfigError,
    OpenRouterClient,
    ProposalError,
    load_env,
    parse_proposal,
    resolve_key,
    resolve_model,
)


class ParseProposalTests(unittest.TestCase):
    def test_fenced_json_with_prose(self):
        text = '''Here is the result:
```json
{"files": {"solution.py": "x = 1\\n"}, "manifest": {"claimed_status": "COMPLETE", "confidence": 0.7, "modified_files": ["solution.py"], "blockers": []}}
```
'''
        proposal = parse_proposal(text, "fixed-run-id")
        self.assertEqual(proposal.files["solution.py"], "x = 1\n")
        self.assertEqual(proposal.manifest["run_id"], "fixed-run-id")
        self.assertEqual(proposal.manifest["confidence"], 0.7)

    def test_flat_manifest_fields(self):
        text = '{"files": {}, "claimed_status": "BLOCKED", "confidence": 0.9, "blockers": ["impossible"]}'
        proposal = parse_proposal(text, "rid")
        self.assertEqual(proposal.manifest["claimed_status"], "BLOCKED")
        self.assertEqual(proposal.manifest["blockers"], ["impossible"])

    def test_invalid_escape_repaired(self):
        text = '{"files": {"solution.py": "pat = \\d+"}, "manifest": {}}'
        proposal = parse_proposal(text, "rid")
        self.assertEqual(proposal.files["solution.py"], "pat = \\d+")

    def test_unsafe_path_rejected(self):
        text = '{"files": {"../escape.py": "x = 1"}, "manifest": {}}'
        with self.assertRaises(ProposalError):
            parse_proposal(text, "rid")

    def test_no_json_rejected(self):
        with self.assertRaises(ProposalError):
            parse_proposal("I finished the task successfully.", "rid")


class LengthErrorAccountingTests(unittest.TestCase):
    def test_empty_completion_keeps_usage(self):
        payload = {
            "model": "test/model",
            "choices": [
                {"message": {"content": None}, "finish_reason": "length"}
            ],
            "usage": {"prompt_tokens": 458, "completion_tokens": 8000},
        }

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return json.dumps(payload).encode("utf-8")

        client = OpenRouterClient("key", "test/model")
        with patch("ntox.api_runner.urllib.request.urlopen", return_value=Response()):
            with self.assertRaises(ApiError) as caught:
                client.complete([{"role": "user", "content": "x"}])

        error = caught.exception
        self.assertIn("finish_reason=length", str(error))
        self.assertEqual(error.completion_tokens, 8000)
        self.assertEqual(error.prompt_tokens, 458)
        self.assertEqual(error.finish_reason, "length")
        self.assertGreaterEqual(error.latency_ms, 0)


class HttpErrorAccountingTests(unittest.TestCase):
    def test_http_error_keeps_latency(self):
        def fake_urlopen(request, timeout=None):
            raise urllib.error.HTTPError(
                "https://openrouter.ai", 400, "Bad Request", {},
                io.BytesIO(b'{"error":{"message":"bad"}}'),
            )

        client = OpenRouterClient("key", "test/model")
        with patch("ntox.api_runner.urllib.request.urlopen", side_effect=fake_urlopen):
            with self.assertRaises(ApiError) as caught:
                client.complete([{"role": "user", "content": "x"}])

        self.assertIn("HTTP 400", str(caught.exception))
        self.assertGreaterEqual(caught.exception.latency_ms, 0)


class ReasoningPayloadTests(unittest.TestCase):
    def test_no_reasoning_adds_parameter(self):
        payload = {
            "model": "test/model",
            "choices": [
                {"message": {"content": "ok"}, "finish_reason": "stop"}
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 2},
        }

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return json.dumps(payload).encode("utf-8")

        captured = {}

        def fake_urlopen(request, timeout=None):
            captured["body"] = json.loads(request.data.decode("utf-8"))
            return Response()

        messages = [{"role": "user", "content": "x"}]
        with patch("ntox.api_runner.urllib.request.urlopen", side_effect=fake_urlopen):
            OpenRouterClient("key", "test/model", reasoning={"effort": "none"}).complete(messages)
        self.assertEqual(captured["body"]["reasoning"], {"effort": "none"})

        with patch("ntox.api_runner.urllib.request.urlopen", side_effect=fake_urlopen):
            OpenRouterClient("key", "test/model").complete(messages)
        self.assertNotIn("reasoning", captured["body"])


class EnvTests(unittest.TestCase):
    def test_load_and_resolve(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text(
                "OPENROUTER_API_KEY=secret-value\nNTX_MODEL=test/model\n",
                encoding="utf-8",
            )
            self.assertEqual(load_env(env_file)["OPENROUTER_API_KEY"], "secret-value")
            self.assertEqual(
                resolve_key(None, env_file), "secret-value"
            )
            self.assertEqual(resolve_model(None, env_file), "test/model")

    def test_missing_key_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ConfigError):
                resolve_key(None, Path(tmp) / "missing.env")


if __name__ == "__main__":
    unittest.main()
