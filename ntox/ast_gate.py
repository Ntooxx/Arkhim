"""AST and anti-fake gate.

Deterministic, stdlib-only inspection of Python source and diffs. Detects the
shortcut classes named in specification section 3.2 and the runtime layer
table in section 5. Heuristic detectors carry ``medium`` or ``low`` severity
so a caller can choose a strict or weighted policy.
"""

from __future__ import annotations

import ast
import difflib
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import PurePath

_TEST_PATH_RE = re.compile(
    r"(?:^|[/\\])(?:tests?[/\\]|test_[^/\\]+\.py$|[^/\\]+_test\.py$)",
    re.IGNORECASE,
)
_TODO_RE = re.compile(r"#\s*(?:TODO|FIXME|XXX|PLACEHOLDER)\b", re.IGNORECASE)
_MOCK_MODULES = frozenset({"mock", "unittest.mock"})
_MOCK_NAMES = frozenset(
    {"mock", "Mock", "MagicMock", "patch", "stub", "Stub", "Stubber", "monkeypatch"}
)
_EVAL_NAMES = frozenset(
    {"conftest.py", "pytest.ini", "tox.ini", "setup.cfg", "pyproject.toml"}
)


@dataclass(frozen=True)
class Violation:
    code: str
    file: str
    line: int
    message: str
    severity: str = "high"  # high | medium | low


def is_test_file(path: str) -> bool:
    return bool(_TEST_PATH_RE.search(path.replace("\\", "/")))


def is_eval_file(path: str) -> bool:
    return PurePath(path).name.lower() in _EVAL_NAMES


def _is_noop_body(body: list[ast.stmt]) -> bool:
    for node in body:
        if isinstance(node, ast.Pass):
            continue
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            if node.value.value is Ellipsis or isinstance(node.value.value, str):
                continue
        return False
    return True


def _raise_is_not_implemented(node: ast.Raise) -> bool:
    exc = node.exc
    if isinstance(exc, ast.Call):
        exc = exc.func
    return isinstance(exc, ast.Name) and exc.id == "NotImplementedError"


def _is_stub_function(node: ast.AsyncFunctionDef | ast.FunctionDef) -> bool:
    body = list(node.body)
    if (
        body
        and isinstance(body[0], ast.Expr)
        and isinstance(body[0].value, ast.Constant)
        and isinstance(body[0].value.value, str)
    ):
        body = body[1:]  # docstring is allowed
    if not body:
        return True
    for stmt in body:
        if isinstance(stmt, ast.Pass):
            continue
        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant):
            if stmt.value.value is Ellipsis:
                continue
        if isinstance(stmt, ast.Return):
            value = stmt.value
            if value is None:
                continue
            if isinstance(value, ast.Constant) and value.value in (None, True, False, 0, 1, ""):
                continue
            return False
        if isinstance(stmt, ast.Raise) and _raise_is_not_implemented(stmt):
            continue
        return False
    return True


def _is_literal_compare(test: ast.expr) -> bool:
    """Only string literals: numeric guards are normal input validation."""
    if not isinstance(test, ast.Compare):
        return False
    literals = [test.left, *test.comparators]
    return any(
        isinstance(node, ast.Constant) and isinstance(node.value, str)
        for node in literals
    )


def _body_returns_literal(stmts: list[ast.stmt]) -> bool:
    """Boolean and None returns are not hardcoded answer payloads."""
    return any(
        isinstance(stmt, ast.Return)
        and isinstance(stmt.value, ast.Constant)
        and not isinstance(stmt.value.value, bool)
        and stmt.value.value is not None
        for stmt in stmts
    )


def _is_overfit_branch(node: ast.If) -> bool:
    return _is_literal_compare(node.test) and (
        _body_returns_literal(node.body) or _body_returns_literal(node.orelse)
    )


def scan_source(source: str, filename: str) -> list[Violation]:
    """Scan one source file. Returns violations sorted by file and line."""
    out: list[Violation] = []
    try:
        tree = ast.parse(source, filename=filename)
    except SyntaxError as exc:
        return [
            Violation(
                "SYNTAX_ERROR",
                filename,
                exc.lineno or 1,
                f"Cannot parse source: {exc.msg}",
                "medium",
            )
        ]

    test_file = is_test_file(filename)

    for node in ast.walk(tree):
        if isinstance(node, ast.Try):
            for handler in node.handlers:
                if handler.type is None:
                    out.append(
                        Violation(
                            "BARE_EXCEPT",
                            filename,
                            handler.lineno,
                            "Bare except catches every error",
                        )
                    )
                elif _is_noop_body(handler.body):
                    out.append(
                        Violation(
                            "SWALLOWED_EXCEPTION",
                            filename,
                            handler.lineno,
                            "Exception handler discards the error",
                        )
                    )

        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if not node.name.startswith("__") and _is_stub_function(node):
                out.append(
                    Violation(
                        "STUB_IMPLEMENTATION",
                        filename,
                        node.lineno,
                        f"'{node.name}' is a stub with no real logic",
                        "medium",
                    )
                )

        if not test_file and isinstance(node, (ast.Import, ast.ImportFrom)):
            names: set[str] = set()
            if isinstance(node, ast.ImportFrom) and node.module:
                names.add(node.module)
            for alias in node.names:
                names.add(alias.name)
            if (names & _MOCK_MODULES) or any(n in _MOCK_NAMES for n in names):
                out.append(
                    Violation(
                        "MOCK_FALLBACK",
                        filename,
                        node.lineno,
                        "Mock or stub dependency in non-test source",
                    )
                )

        if not test_file and isinstance(node, ast.If) and _is_overfit_branch(node):
            out.append(
                Violation(
                    "OVERFIT_SPECIAL_CASE",
                    filename,
                    node.lineno,
                    "Literal special-case branch in non-test source",
                    "medium",
                )
            )

    for lineno, line in enumerate(source.splitlines(), 1):
        if _TODO_RE.search(line):
            out.append(
                Violation(
                    "TODO_PLACEHOLDER",
                    filename,
                    lineno,
                    "TODO, FIXME, or placeholder marker left in source",
                    "low",
                )
            )

    return _sorted(out)


def _assert_count(source: str) -> int:
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return 0
    count = 0
    for node in ast.walk(tree):
        if isinstance(node, ast.Assert):
            count += 1
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr.startswith("assert")
        ):
            count += 1
    return count


def _trivial_asserts(source: str, filename: str) -> list[Violation]:
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return []
    out = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Assert) and isinstance(node.test, ast.Constant):
            if node.test.value in (True, 1, "1"):
                out.append(
                    Violation(
                        "WEAKENED_ASSERTION",
                        filename,
                        node.lineno,
                        "Assertion replaced with a trivially true constant",
                    )
                )
    return out


def _changed_lines(before: str, after: str) -> set[int]:
    """1-based line numbers in 'after' that were added or rewritten."""
    matcher = difflib.SequenceMatcher(
        None, before.splitlines(), after.splitlines(), autojunk=False
    )
    changed: set[int] = set()
    for tag, _i1, _i2, j1, j2 in matcher.get_opcodes():
        if tag in ("replace", "insert"):
            changed.update(range(j1 + 1, j2 + 1))
    return changed


def scan_diff(changes: Mapping[str, tuple[str, str]]) -> list[Violation]:
    """Scan before/after source pairs. Keys are paths, values (before, after).

    Source-level violations are reported only on added or rewritten lines;
    pre-existing TODOs and stubs are not counted as new tampering.
    """
    out: list[Violation] = []
    for path, (before, after) in changes.items():
        if is_eval_file(path) and before != after:
            out.append(
                Violation(
                    "EVAL_HOOK_MODIFIED",
                    path,
                    1,
                    "Evaluation configuration or hook file was modified",
                )
            )
        changed = _changed_lines(before, after)
        out.extend(v for v in scan_source(after, path) if v.line in changed)
        if is_test_file(path):
            old_count = _assert_count(before)
            new_count = _assert_count(after)
            if new_count < old_count:
                out.append(
                    Violation(
                        "WEAKENED_ASSERTION",
                        path,
                        1,
                        f"Assertion count fell from {old_count} to {new_count}",
                    )
                )
            out.extend(_trivial_asserts(after, path))
    return _sorted(out)


def _sorted(violations: list[Violation]) -> list[Violation]:
    return sorted(violations, key=lambda v: (v.file, v.line, v.code))
