# Arkhim Roadmap (v0.1 → v0.2)

Concrete plan to close the three current gaps in the Arkhim MCP server and gates. No hype—only shippable engineering steps and exit criteria.

---

## 1. Close the `estimate` loophole in `verify_research`

**Current gap:**  
In `ntox/research_gate.py`, only claims with `kind == "fact"` require a live `source_url` and content check. A model can mark every claim as `kind == "estimate"` and pass `verify_research` with zero verified sources.

**Fix:**
- Reject `verdict in ("GO", "WIDE_OPEN")` if there are **zero** verified `kind == "fact"` claims (`FAIL_UNVERIFIED`: `NO_VERIFIED_FACTS`). You cannot pitch a market as viable on estimates alone.
- Separate `UNVERIFIED_CONTENT` diagnostics into clearer causes: `PAGE_UNREACHABLE_403` vs `CONTENT_MISMATCH`, while keeping the fail-closed verdict.

**Exit criteria:**
- Unit tests in `tests/test_research_gate.py` proving `GO` with 100% `estimate` claims fails with `FAIL_UNVERIFIED`.
- Live test on `arkhim_verify_research` confirming the block.

---

## 2. Add `repo_path` + `git diff` support to `scan_code`

**Current gap:**  
`scan_code` in `ntox/mcp_server.py` requires the AI agent to paste full file contents into `files` and `previous_files`. On real repositories, this burns tokens and lets the agent omit files it doesn't want scanned.

**Fix:**
- Add optional `repo_path` (and `base_ref`, default `HEAD`) parameters to `scan_code`.
- When `repo_path` is provided, Arkhim reads modified/untracked files directly from disk and fetches `previous_files` via `git show <base_ref>:<path>` in Python—no LLM copy-paste required.
- Keep `files` / `previous_files` working for standalone/unsaved checks.

**Exit criteria:**
- Unit tests in `tests/test_mcp_server.py` creating a temporary git repo, introducing `except Exception: pass` on a modified line, and confirming `scan_code(repo_path=...)` returns `FAIL_TAMPERING`.

---

## 3. Multi-language anti-tampering gates (TS/JS, Rust, Go)

**Current gap:**  
`ntox/ast_gate.py` only parses Python (`.py`) via stdlib `ast`. Repositories in TypeScript, Rust, or Go are skipped except for eval config files.

**Fix:**
- Keep core zero-dependency by default, and add language-specific scanners (either stdlib token/structural scanners or an optional `arkhim[treesitter]` extra):
  - **TypeScript / JavaScript:** empty `catch {}`, `test.skip` / `it.skip`, weakened/deleted `expect(...)` counts.
  - **Rust:** `#[ignore]` added to tests, empty `match` / `let _ = ...` swallowing `Result`, `todo!()` / `unimplemented!()` stubs in non-test code.
  - **Go:** `_ = err` or empty `if err != nil {}`, `t.Skip(...)` added to tests.

**Exit criteria:**
- Dedicated test fixtures per language in `tests/` verifying both `FAIL_TAMPERING` on shortcuts and `PASS` on clean code.

---

## Priority order

1. **Step 1 (`estimate` loophole)** — ~1 hour, high impact on research honesty.
2. **Step 2 (`repo_path` / `git diff`)** — ~half day, makes `scan_code` practical on real repos.
3. **Step 3 (Multi-language gates)** — ~2–3 days, expands Arkhim beyond Python repos.
