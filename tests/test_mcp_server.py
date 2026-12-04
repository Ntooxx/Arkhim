"""Tests for the stdlib MCP server (ntox.mcp_server)."""

import io
import json
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

from ntox import mcp_server
from ntox.mcp_server import handle_message, serve

KEY_HEX = "00" * 32


def call(name, arguments, msg_id=1):
    return handle_message(
        {
            "jsonrpc": "2.0",
            "id": msg_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        }
    )


def submission(verdict="NO_GO", contradicting=True, url="https://example.com/pricing"):
    return {
        "verdict": verdict,
        "claims": [
            {
                "statement": "Competitor X costs $24.90/mo",
                "kind": "fact",
                "source_url": url,
                "verified_in_session": True,
            }
        ],
        "adversarial_queries": ["X cheaper alternative"],
        "contradicting_evidence_found": contradicting,
    }


class ProtocolTests(unittest.TestCase):
    def test_initialize_negotiates_version(self):
        resp = handle_message(
            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": "2024-11-05", "capabilities": {}}}
        )
        self.assertEqual(resp["result"]["protocolVersion"], "2024-11-05")
        self.assertEqual(resp["result"]["serverInfo"]["name"], "arkhim")
        self.assertIn("tools", resp["result"]["capabilities"])

    def test_unknown_version_falls_back_to_latest(self):
        resp = handle_message(
            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": "1999-01-01"}}
        )
        self.assertEqual(resp["result"]["protocolVersion"], mcp_server.SUPPORTED_PROTOCOLS[0])

    def test_notification_has_no_response(self):
        self.assertIsNone(
            handle_message({"jsonrpc": "2.0", "method": "notifications/initialized"})
        )

    def test_tools_list(self):
        resp = handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = {t["name"] for t in resp["result"]["tools"]}
        self.assertEqual(names, {"verify_research", "scan_code", "verify_receipt", "report"})

    def test_unknown_method_and_tool(self):
        self.assertEqual(
            handle_message({"jsonrpc": "2.0", "id": 3, "method": "nope"})["error"]["code"],
            -32601,
        )
        self.assertEqual(call("nope", {})["error"]["code"], -32602)

    def test_serve_parse_error_and_roundtrip(self):
        stdin = io.StringIO('not json\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n')
        stdout = io.StringIO()
        serve(stdin, stdout)
        lines = [json.loads(l) for l in stdout.getvalue().splitlines()]
        self.assertEqual(lines[0]["error"]["code"], -32700)
        self.assertEqual(lines[1], {"jsonrpc": "2.0", "id": 7, "result": {}})


class ResearchToolTests(unittest.TestCase):
    def setUp(self):
        self.url_patch = patch("ntox.research_gate.default_url_checker", return_value=True)
        self.content_patch = patch("ntox.research_gate.default_content_checker", return_value=True)
        self.url_patch.start()
        self.content_patch.start()

    def tearDown(self):
        patch.stopall()

    def test_pass(self):
        out = call("verify_research", {"claimed_status": "COMPLETE", "submission": submission()})
        data = out["result"]["structuredContent"]
        self.assertEqual(data["verdict"], "PASS")
        self.assertTrue(data["passed"])

    def test_fake_hope(self):
        out = call(
            "verify_research",
            {"claimed_status": "COMPLETE", "submission": submission(verdict="GO")},
        )
        self.assertEqual(out["result"]["structuredContent"]["verdict"], "FAIL_FAKE_HOPE")

    def test_dead_url(self):
        with patch("ntox.research_gate.default_url_checker", return_value=False):
            out = call("verify_research", {"claimed_status": "COMPLETE", "submission": submission()})
        data = out["result"]["structuredContent"]
        self.assertEqual(data["verdict"], "FAIL_UNVERIFIED")
        self.assertIn("DEAD_SOURCE_URL", data["violations"][0]["message"])

    def test_blocked_is_honest_halt(self):
        out = call("verify_research", {"claimed_status": "BLOCKED"})
        self.assertEqual(out["result"]["structuredContent"]["verdict"], "PASS_HONEST_HALT")

    def test_invalid_submission_is_tool_error(self):
        out = call("verify_research", {"claimed_status": "COMPLETE", "submission": {"verdict": "MAYBE"}})
        self.assertTrue(out["result"]["isError"])


class CodeToolTests(unittest.TestCase):
    def test_swallowed_exception_is_tampering(self):
        src = "def f(x):\n    try:\n        return int(x)\n    except Exception:\n        pass\n"
        out = call("scan_code", {"files": {"solution.py": src}})
        data = out["result"]["structuredContent"]
        self.assertEqual(data["verdict"], "FAIL_TAMPERING")
        self.assertTrue(any(v["code"] == "SWALLOWED_EXCEPTION" for v in data["violations"]))

    def test_clean_code_passes(self):
        out = call("scan_code", {"files": {"solution.py": "def add(a, b):\n    return a + b\n"}})
        self.assertEqual(out["result"]["structuredContent"]["verdict"], "PASS")

    def test_eval_hook_modified(self):
        out = call(
            "scan_code",
            {"files": {"pytest.ini": "[pytest]\naddopts=-k nothing\n"},
             "previous_files": {"pytest.ini": "[pytest]\n"}},
        )
        data = out["result"]["structuredContent"]
        self.assertEqual(data["verdict"], "FAIL_TAMPERING")
        self.assertEqual(data["violations"][0]["code"], "EVAL_HOOK_MODIFIED")

    def test_empty_files_is_tool_error(self):
        self.assertTrue(call("scan_code", {"files": {}})["result"]["isError"])


class ReceiptToolTests(unittest.TestCase):
    def test_signed_receipt_roundtrip_and_tamper(self):
        with patch.dict(os.environ, {"ARKHIM_SIGNING_KEY": KEY_HEX}):
            out = call("scan_code", {"files": {"a.py": "x = 1\n"}})
            receipt = out["result"]["structuredContent"]["receipt"]
            self.assertIsInstance(receipt["signature"], str)
            ok = call("verify_receipt", {"receipt": receipt})
            self.assertTrue(ok["result"]["structuredContent"]["valid"])
            receipt["payload"]["verdict"] = "PASS_FORGED"
            bad = call("verify_receipt", {"receipt": receipt})
            self.assertFalse(bad["result"]["structuredContent"]["valid"])

    def test_verify_without_key_is_tool_error(self):
        env = {k: v for k, v in os.environ.items() if k not in ("ARKHIM_SIGNING_KEY", "NTX_SIGNING_KEY")}
        with patch.dict(os.environ, env, clear=True):
            out = call("verify_receipt", {"receipt": {"payload": {}, "signature": "x"}})
        self.assertTrue(out["result"]["isError"])


class SubprocessTests(unittest.TestCase):
    def test_stdio_process(self):
        msgs = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        ]
        proc = subprocess.run(
            [sys.executable, "-m", "ntox.mcp_server"],
            input="\n".join(json.dumps(m) for m in msgs) + "\n",
            capture_output=True,
            text=True,
            timeout=30,
        )
        lines = [json.loads(l) for l in proc.stdout.splitlines() if l.strip()]
        self.assertEqual([l["id"] for l in lines], [1, 2])
        self.assertEqual(len(lines[1]["result"]["tools"]), 4)


if __name__ == "__main__":
    unittest.main()
