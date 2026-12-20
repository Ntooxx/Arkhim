const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  RuntimeLogger,
  redactSecrets,
} = require("../app/mission-control/logger");
const { AgentHarness } = require("../app/mission-control/harness");
const {
  buildSanitizedChildEnv,
} = require("../app/mission-control/harness-tools");
const ui = require("../app/mission-control/ui-helpers");

test("RuntimeLogger redacts API keys & Bearer tokens and rotates oversized logs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-log-"));
  const logger = new RuntimeLogger({ dir: tmpDir, maxBytes: 400 });

  assert.equal(
    redactSecrets(
      "key=sk-or-v1-abcdef1234567890 auth=Bearer tok_secret_999999",
    ),
    "key=[REDACTED] auth=[REDACTED]",
  );

  for (let i = 0; i < 6; i++) {
    logger.log("info", "test_event", {
      i,
      header: "Bearer super_secret_token_value_12345",
      key: "sk-or-v1-11223344556677889900",
    });
  }

  const raw = fs.readFileSync(logger.runtimeFile, "utf8");
  assert.ok(!raw.includes("super_secret_token"));
  assert.ok(!raw.includes("11223344556677889900"));
  assert.ok(raw.includes("[REDACTED]"));
  assert.ok(
    fs.existsSync(`${logger.runtimeFile}.1`),
    "expected rotated .1 log",
  );
  assert.ok(logger.recentLogs(10).length >= 1);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Policy Gate writes SHA-256 hash-chained audit trail and detects tampering", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-audit-ws-"));
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-audit-log-"));
  const logger = new RuntimeLogger({ dir: logDir });
  const harness = new AgentHarness({ workspaceRoot: ws, logger });

  const p1 = harness.requireOperatorGate(
    "Test Agent",
    "delete_file secret.txt",
    "DELETE_FILE: secret.txt",
  );
  const [nodeId1] = Array.from(harness.pendingGates.keys());
  harness.resolveGate(nodeId1, "blocked");
  assert.equal(await p1, "blocked");

  const p2 = harness.requireOperatorGate(
    "Test Agent",
    "rm -rf dist",
    "DESTRUCTIVE_COMMAND: rm -rf dist",
  );
  const [nodeId2] = Array.from(harness.pendingGates.keys());
  harness.resolveGate(nodeId2, "allowed");
  assert.equal(await p2, "allowed");

  const okCheck = logger.verifyAuditChain();
  assert.equal(okCheck.ok, true);
  assert.equal(okCheck.intact, true);
  assert.equal(okCheck.count, 2);

  // Tamper with record #0 on disk and verify chain breaks cleanly at index 0
  const tampered = fs
    .readFileSync(logger.auditFile, "utf8")
    .replace('"decision":"blocked"', '"decision":"allowed"');
  fs.writeFileSync(logger.auditFile, tampered, "utf8");

  const badCheck = logger.verifyAuditChain();
  assert.equal(badCheck.ok, false);
  assert.equal(badCheck.intact, false);
  assert.equal(badCheck.brokenAt, 0);

  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(logDir, { recursive: true, force: true });
});

test("saveWorkspaceFileVerified catches broken JS on manual save and passes valid JS", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-save-"));
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-save-log-"));
  const logger = new RuntimeLogger({ dir: logDir });
  const harness = new AgentHarness({ workspaceRoot: ws, logger });

  const bad = await harness.saveWorkspaceFileVerified(
    "broken.js",
    "function oops( {\n  return 1;\n}\n",
  );
  assert.equal(bad.ok, true);
  assert.equal(bad.verified, false);
  assert.ok(bad.verification && !bad.verification.ok);

  const good = await harness.saveWorkspaceFileVerified(
    "clean.js",
    "export function greet(name) {\n  return `hi ${name}`;\n}\n",
  );
  assert.equal(good.ok, true);
  assert.equal(good.verified, true);

  // Also check symbol-backed enrichTargetContext resolves greet directly
  const resolved = harness.enrichTargetContext({ id: "greet", text: "greet" });
  assert.equal(resolved.file, "clean.js");
  assert.equal(resolved.line, 1);
  assert.equal(resolved.matchedSymbol?.symbol, "greet");

  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(logDir, { recursive: true, force: true });
});

test("getDiagnostics returns zero secrets even when an OpenRouter key is configured", () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-diag-"));
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-diag-log-"));
  const logger = new RuntimeLogger({ dir: logDir });
  const harness = new AgentHarness({ workspaceRoot: ws, logger });
  const secretKey = "sk-or-v1-never_ever_leak_this_key_9999";
  harness.configure({ apiKey: secretKey });

  const diag = harness.getDiagnostics();
  assert.equal(diag.hasApiKey, true);
  assert.equal(diag.toolsCount, 17);
  assert.equal(diag.auditChain.intact, true);
  assert.ok(!JSON.stringify(diag).includes(secretKey));

  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(logDir, { recursive: true, force: true });
});

test("ui-helpers monochrome syntax highlighter escapes XSS and highlights code tokens", () => {
  const html = ui.renderCodeWithLineNumbers(
    'const x = "<script>alert(1)</script>"; // note 42',
  );
  assert.ok(!html.includes("<script>"), "raw <script> must be escaped");
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes('<span class="syn-kw">const</span>'));
  assert.ok(html.includes('<span class="syn-str">'));
  assert.ok(html.includes('<span class="syn-com">// note 42</span>'));
});

test("buildSanitizedChildEnv strips host secrets while preserving safe runtime vars", () => {
  const clean = buildSanitizedChildEnv({
    PATH: "C:\\Windows\\System32",
    NODE_ENV: "development",
    OPENROUTER_API_KEY: "sk-or-v1-secret",
    AWS_ACCESS_KEY_ID: "AKIA...",
    GITHUB_PAT: "ghp_secret",
    MY_DB_PASSWORD: "pw",
    NPM_TOKEN: "npm_secret",
  });
  assert.equal(clean.PATH, "C:\\Windows\\System32");
  assert.equal(clean.NODE_ENV, "development");
  assert.equal(clean.OPENROUTER_API_KEY, undefined);
  assert.equal(clean.AWS_ACCESS_KEY_ID, undefined);
  assert.equal(clean.GITHUB_PAT, undefined);
  assert.equal(clean.MY_DB_PASSWORD, undefined);
  assert.equal(clean.NPM_TOKEN, undefined);
});
