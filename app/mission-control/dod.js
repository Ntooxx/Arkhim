// ARKHIM Phase 2 — Executable Definition of Done (DoD) Engine
// Deterministic, 0-token multi-tier verification matrix:
//   Tier 0: Syntax & broken-file gate (via verifier.js)
//   Tier 1: Typecheck & lint (tsconfig / package.json / Cargo.toml / .arkhim/dod.json)
//   Tier 2: Project tests (npm test / pytest / cargo test / .arkhim/dod.json)
//   Tier 3: Preview smoke load & DOM/content assertions
// Finish remains blocked in AgentHarness until the matrix is green (or bounded repair limit hits).

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { verifyFile } = require("./verifier");
const { analyzeWorkspace } = require("./analyzer");
const {
  loadArchitectureContract,
  evaluateArchitectureDrift,
} = require("./arch-guard");
const { buildSanitizedChildEnv } = require("./harness-tools");
const { runInDockerSandbox } = require("./sandbox");

const DEFAULT_MAX_REPAIRS = 2;
const DEFAULT_CMD_TIMEOUT_MS = 30000;

function loadDodContract(workspaceRoot) {
  const contractPath = path.join(workspaceRoot, ".arkhim", "dod.json");
  if (!fs.existsSync(contractPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(contractPath, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    return raw;
  } catch (err) {
    return {
      invalid: true,
      error: `Invalid .arkhim/dod.json: ${err?.message || "parse error"}`,
    };
  }
}

function isPlaceholderNpmTest(script) {
  const s = String(script || "").trim();
  return !s || /no test specified/i.test(s);
}

function discoverProjectChecks(workspaceRoot) {
  const checks = [];
  const pkgPath = path.join(workspaceRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const scripts = pkg?.scripts || {};
      if (typeof scripts.typecheck === "string" && scripts.typecheck.trim()) {
        checks.push({
          id: "npm:typecheck",
          tier: 1,
          kind: "command",
          label: "Typecheck (npm run typecheck)",
          command: "npm run typecheck",
          timeoutMs: 30000,
        });
      } else if (fs.existsSync(path.join(workspaceRoot, "tsconfig.json"))) {
        const localTsc = path.join(
          workspaceRoot,
          "node_modules",
          ".bin",
          process.platform === "win32" ? "tsc.cmd" : "tsc",
        );
        if (fs.existsSync(localTsc)) {
          checks.push({
            id: "tsc:noEmit",
            tier: 1,
            kind: "command",
            label: "TypeScript Check (tsc --noEmit)",
            command: "npx --no-install tsc --noEmit",
            timeoutMs: 30000,
          });
        }
      }
      if (typeof scripts.lint === "string" && scripts.lint.trim()) {
        checks.push({
          id: "npm:lint",
          tier: 1,
          kind: "command",
          label: "Lint (npm run lint)",
          command: "npm run lint",
          timeoutMs: 30000,
        });
      }
      if (!isPlaceholderNpmTest(scripts.test)) {
        checks.push({
          id: "npm:test",
          tier: 2,
          kind: "command",
          label: "Unit Tests (npm test)",
          command: "npm test",
          timeoutMs: 45000,
        });
      }
    } catch {}
  }

  if (fs.existsSync(path.join(workspaceRoot, "Cargo.toml"))) {
    checks.push({
      id: "cargo:check",
      tier: 1,
      kind: "command",
      label: "Rust Check (cargo check)",
      command: "cargo check",
      timeoutMs: 45000,
    });
    checks.push({
      id: "cargo:test",
      tier: 2,
      kind: "command",
      label: "Rust Tests (cargo test)",
      command: "cargo test",
      timeoutMs: 60000,
    });
  }

  if (
    fs.existsSync(path.join(workspaceRoot, "pytest.ini")) ||
    fs.existsSync(path.join(workspaceRoot, "pyproject.toml"))
  ) {
    const hasTestsDir =
      fs.existsSync(path.join(workspaceRoot, "tests")) ||
      fs.existsSync(path.join(workspaceRoot, "test"));
    if (hasTestsDir) {
      checks.push({
        id: "python:pytest",
        tier: 2,
        kind: "command",
        label: "Python Tests (pytest)",
        command: "pytest -q",
        timeoutMs: 45000,
      });
    }
  }

  return checks;
}

async function runCommandCheck({
  workspaceRoot,
  command,
  timeoutMs = DEFAULT_CMD_TIMEOUT_MS,
  dockerSandbox = false,
  dockerImage,
  dockerNetworkNone = true,
  dockerExecImpl = null,
  execFileImpl = execFile,
}) {
  const t0 = performance.now();
  if (dockerSandbox) {
    const res = await runInDockerSandbox({
      workspaceRoot,
      command,
      image: dockerImage,
      networkNone: dockerNetworkNone,
      timeoutMs,
      ...(dockerExecImpl ? { execFileImpl: dockerExecImpl } : {}),
    });
    return {
      ok: Boolean(res.ok),
      code: res.code ?? (res.ok ? 0 : 1),
      sandboxed: true,
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      stdout: String(res.stdout || "").slice(0, 2000),
      stderr: String(res.stderr || res.error || "").slice(0, 2000),
    };
  }

  const shell = process.platform === "win32" ? "cmd.exe" : "sh";
  const shellArgs =
    process.platform === "win32"
      ? ["/d", "/s", "/c", command]
      : ["-c", command];

  const childEnv = buildSanitizedChildEnv();
  delete childEnv.NODE_TEST_CONTEXT;

  return await new Promise((resolve) => {
    execFileImpl(
      shell,
      shellArgs,
      {
        cwd: workspaceRoot,
        env: childEnv,
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err?.code ?? 0,
          sandboxed: false,
          durationMs: Math.round((performance.now() - t0) * 10) / 10,
          stdout: String(stdout || "").slice(0, 2000),
          stderr: String(stderr || err?.message || "").slice(0, 2000),
        });
      },
    );
  });
}

async function runPreviewSmokeCheck({
  url,
  assertText = [],
  forbidText = [],
  fetchImpl = fetch,
}) {
  const t0 = performance.now();
  const safeUrl = String(url || "").trim();
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(safeUrl)) {
    return {
      ok: false,
      durationMs: 0,
      detail: "Preview smoke check only allows localhost/127.0.0.1 URLs.",
    };
  }
  try {
    const res = await fetchImpl(safeUrl, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.text();
    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        durationMs,
        detail: `Preview returned HTTP ${res.status}`,
      };
    }
    if (!body.trim()) {
      return {
        ok: false,
        status: res.status,
        durationMs,
        detail: "Preview returned empty response body.",
      };
    }
    const missing = [];
    for (const needle of Array.isArray(assertText) ? assertText : []) {
      if (needle && !body.includes(String(needle))) {
        missing.push(String(needle));
      }
    }
    const forbidden = [];
    for (const bad of Array.isArray(forbidText) ? forbidText : []) {
      if (bad && body.includes(String(bad))) {
        forbidden.push(String(bad));
      }
    }
    if (missing.length || forbidden.length) {
      const parts = [];
      if (missing.length) parts.push(`missing text: ${missing.join(", ")}`);
      if (forbidden.length)
        parts.push(`forbidden text found: ${forbidden.join(", ")}`);
      return {
        ok: false,
        status: res.status,
        durationMs,
        detail: `DOM/content assertion failed (${parts.join("; ")})`,
      };
    }
    return {
      ok: true,
      status: res.status,
      durationMs,
      detail: `HTTP ${res.status} (${body.length} bytes)`,
    };
  } catch (err) {
    return {
      ok: false,
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      detail: `Preview smoke load failed: ${err?.message || "unreachable"}`,
    };
  }
}

async function runDefinitionOfDone({
  workspaceRoot,
  touchedFiles = [],
  brokenFiles = [],
  previewUrl = "",
  dockerSandbox = false,
  dockerImage,
  dockerNetworkNone = true,
  dockerExecImpl = null,
  execFileImpl = execFile,
  fetchImpl = fetch,
  skipAutoCommands = false,
} = {}) {
  const startedAt = performance.now();
  const matrix = [];
  const contract = loadDodContract(workspaceRoot);

  if (contract?.invalid) {
    matrix.push({
      id: "dod:contract",
      tier: 0,
      label: "DoD Contract (.arkhim/dod.json)",
      ok: false,
      durationMs: 0,
      detail: contract.error,
    });
    return {
      ok: false,
      passed: 0,
      failed: 1,
      total: 1,
      durationMs: 0,
      maxRepairAttempts: DEFAULT_MAX_REPAIRS,
      matrix,
    };
  }

  // Tier 0: Syntax verification on all touched or previously broken files
  const filesToVerify = Array.from(
    new Set([...(touchedFiles || []), ...(brokenFiles || [])].filter(Boolean)),
  );
  if (filesToVerify.length > 0) {
    const t0 = performance.now();
    const syntaxFailures = [];
    for (const rel of filesToVerify) {
      const full = path.resolve(workspaceRoot, rel);
      if (!fs.existsSync(full)) continue;
      const res = await verifyFile(full, rel);
      if (!res.ok) {
        syntaxFailures.push(
          `${rel}${res.line ? `:${res.line}` : ""} — ${res.message}`,
        );
      }
    }
    matrix.push({
      id: "tier0:syntax",
      tier: 0,
      label: `Syntax & Brace Check (${filesToVerify.length} files)`,
      ok: syntaxFailures.length === 0,
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      detail:
        syntaxFailures.length === 0
          ? `All ${filesToVerify.length} modified file(s) passed syntax verification.`
          : syntaxFailures.join("\n"),
    });
  }

  // Tier 1 (Arch Guard): Active architecture contract check (arkhim.arch.json)
  const archContract = loadArchitectureContract(workspaceRoot);
  if (archContract) {
    const tArch = performance.now();
    const archAnalysis = archContract.invalid
      ? null
      : analyzeWorkspace(workspaceRoot);
    const drift = evaluateArchitectureDrift(archAnalysis, archContract);
    matrix.push({
      id: "tier1:arch-guard",
      tier: 1,
      label: "Architecture Guardrail (arkhim.arch.json)",
      ok: drift.ok,
      durationMs: Math.round((performance.now() - tArch) * 10) / 10,
      detail: drift.ok
        ? drift.summary
        : drift.violations.map((v) => `- ${v.detail}`).join("\n"),
    });
  }

  // Tier 1 & Tier 2: Contract checks OR auto-discovered project checks
  let commandChecks = [];
  if (Array.isArray(contract?.checks)) {
    commandChecks = contract.checks
      .filter((c) => c && typeof c.command === "string" && c.command.trim())
      .map((c, idx) => ({
        id: String(c.id || `contract:${idx + 1}`),
        tier: Number.isFinite(Number(c.tier)) ? Number(c.tier) : 2,
        label: String(c.label || c.command),
        command: String(c.command).trim(),
        timeoutMs: Math.min(
          120000,
          Math.max(2000, Number(c.timeoutMs) || DEFAULT_CMD_TIMEOUT_MS),
        ),
      }));
  } else if (!skipAutoCommands) {
    commandChecks = discoverProjectChecks(workspaceRoot);
  }

  for (const chk of commandChecks) {
    const res = await runCommandCheck({
      workspaceRoot,
      command: chk.command,
      timeoutMs: chk.timeoutMs,
      dockerSandbox,
      dockerImage,
      dockerNetworkNone,
      dockerExecImpl,
      execFileImpl,
    });
    const detail = res.ok
      ? `Passed (${res.durationMs}ms${res.sandboxed ? " · Docker" : ""})`
      : [
          `Exit ${res.code}`,
          res.stderr ? `stderr:\n${res.stderr}` : "",
          res.stdout ? `stdout:\n${res.stdout}` : "",
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 1800);
    matrix.push({
      id: chk.id,
      tier: chk.tier,
      label: chk.label,
      command: chk.command,
      ok: res.ok,
      durationMs: res.durationMs,
      detail,
    });
  }

  // Tier 3: Preview smoke load & DOM/content assertions
  const smokeUrl = String(contract?.preview?.url || previewUrl || "").trim();
  if (smokeUrl) {
    const smoke = await runPreviewSmokeCheck({
      url: smokeUrl,
      assertText: contract?.preview?.assertText || [],
      forbidText: contract?.preview?.forbidText || [],
      fetchImpl,
    });
    matrix.push({
      id: "tier3:preview-smoke",
      tier: 3,
      label: "Preview Smoke & DOM Check",
      ok: smoke.ok,
      durationMs: smoke.durationMs,
      detail: smoke.detail,
    });
  }

  const passed = matrix.filter((m) => m.ok).length;
  const failed = matrix.length - passed;
  const maxRepairAttempts = Math.min(
    5,
    Math.max(
      0,
      Number.isFinite(Number(contract?.maxRepairAttempts))
        ? Number(contract.maxRepairAttempts)
        : DEFAULT_MAX_REPAIRS,
    ),
  );

  return {
    ok: failed === 0,
    passed,
    failed,
    total: matrix.length,
    durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    maxRepairAttempts,
    hasContract: Boolean(contract),
    matrix,
  };
}

function formatDodFailurePrompt(report, attempt, maxAttempts) {
  const failures = (report?.matrix || []).filter((m) => !m.ok);
  const lines = [
    `[DEFINITION OF DONE GATE BLOCKED — Attempt ${attempt}/${maxAttempts}]`,
    `Finish is blocked because ${failures.length} deterministic verification check(s) failed:`,
  ];
  for (const f of failures) {
    lines.push(`\n### [Tier ${f.tier}] ${f.label}`);
    lines.push(f.detail || "Check failed.");
  }
  lines.push(
    "\nFix the root cause using edit_file / replace_lines / write_file (do NOT bypass or delete tests). Once fixed, finish normally and the DoD matrix will re-run automatically.",
  );
  return lines.join("\n");
}

module.exports = {
  loadDodContract,
  discoverProjectChecks,
  runPreviewSmokeCheck,
  runDefinitionOfDone,
  formatDodFailurePrompt,
};
