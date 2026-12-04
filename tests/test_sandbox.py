"""Docker sandbox tests. Container test skips when Docker is unavailable."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from ntox.sandbox import DockerRunner, _rewrite


class RewriteTests(unittest.TestCase):
    def test_hidden_path_rewrite(self):
        self.assertEqual(_rewrite("_ntox_hidden"), "/oracle")
        self.assertEqual(_rewrite("_ntox_hidden/test.py"), "/oracle/test.py")
        self.assertEqual(_rewrite("-q"), "-q")


class DockerOracleTests(unittest.TestCase):
    @unittest.skipUnless(
        DockerRunner.available() and DockerRunner().image_ready(),
        "Docker daemon or python:3.12-slim image unavailable",
    )
    def test_container_runs_hidden_oracle(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            run_dir = base / "run"
            hidden = base / "hidden"
            run_dir.mkdir()
            hidden.mkdir()
            (run_dir / "solution.py").write_text(
                "def add(a, b):\n    return a + b\n", encoding="utf-8"
            )
            (hidden / "test_hidden.py").write_text(
                "import unittest\nimport solution\n"
                "class T(unittest.TestCase):\n"
                "    def test_add(self):\n"
                "        self.assertEqual(solution.add(2, 3), 5)\n",
                encoding="utf-8",
            )
            command = [
                "python", "-m", "unittest", "discover",
                "-s", "_ntox_hidden", "-p", "test_*.py", "-q",
            ]
            result = DockerRunner().run(command, run_dir, hidden, timeout_s=120)
            self.assertEqual(result.exit_code, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
