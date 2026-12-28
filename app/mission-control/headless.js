// ARKHIM Phase 2 — Headless Autonomous Loop Runner & Capability Manifest
// Executes `arkhim-dive run --task "..." --sandbox docker --verify full` without Electron GUI:
//   - Capability Manifest enforces allowedWritePaths, allowShell, networkNone, and maxCostUsd
//   - Optional isolated git worktree + branch creation
//   - Full DoD verification matrix + Semantic Diff + tamper-evident Policy Audit
//   - Emits a structured Evidence Bundle (evidence.json + replay.jsonl)

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { AgentHarness } = require("./harness");
const { RuntimeLogger } = require("./logger");

function normalizeCapabilities(raw = {}) {
  const allowedWritePaths = Array.isArray(raw.allowedWritePaths)
    ? raw.allowedWritePaths
        .map((p) =>
          String(p || "")
            .replace(/\\/g, "/")
            .replace(/^\.\/+/, "")
            .replace(/^\/+/, "")
            .trim(),
        )
        .filter(Boolean)
    : [];
  const sandbox = raw.sandbox === "host" ? "host" : "docker";
  const verify = ["full", "syntax", "none"].includes(raw.verify)
    ? raw.verify
    : "full";
  const maxCostUsd = Number.isFinite(Number(raw.maxCostUsd))
    ? Math.max(0.01, Math.min(25, Number(raw.maxCostUsd)))
    : 0.3;
  return {
    allowedWritePaths,
    allowShell: raw.allowShell !== false,
    networkNone: raw.networkNone !== false,
    sandbox,
    verify,
    maxCostUsd,
  };
}

function isPathAllowedByManifest(relPath, capabilities) {
  const allowed = capabilities?.allowedWritePaths;
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const norm = String(relPath || "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
  return allowed.some((prefix) => {
    const clean = prefix.endsWith("/") ? prefix : `${prefix}/`;
    return norm === prefix || norm.startsWith(clean);
  });
}

function createIsolatedWorktree(repoRoot, runId) {
  const branch = `arkhim/run-${runId}`;
  const worktreeDir = path.join(
    os.tmpdir(),
    `arkhim-wt-${runId}-${Date.now().toString(36)}`,
  );
  execFileSync("git", ["worktree", "add", "-b", branch, worktreeDir], {
    cwd: repoRoot,
    stdio: "pipe",
  });
  return { branch, worktreeDir };
}

function parseHeadlessArgs(argv = []) {
  const args = {
    task: "",
    workspace: process.cwd(),
    sandbox: "docker",
    verify: "full",
    maxCostUsd: 0.3,
    allowedWritePaths: [],
    allowShell: true,
    networkNone: true,
    worktree: false,
    evidenceDir: "",
    model: "",
    backend: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === "--task" && next) {
      args.task = next;
      i++;
    } else if ((flag === "--workspace" || flag === "--cwd") && next) {
      args.workspace = path.resolve(next);
      i++;
    } else if (flag === "--sandbox" && next) {
      args.sandbox = next;
      i++;
    } else if (flag === "--verify" && next) {
      args.verify = next;
      i++;
    } else if (flag === "--max-cost" && next) {
      args.maxCostUsd = Number(next);
      i++;
    } else if (flag === "--allow-path" && next) {
      args.allowedWritePaths.push(next);
      i++;
    } else if (flag === "--no-shell") {
      args.allowShell = false;
    } else if (flag === "--allow-network") {
      args.networkNone = false;
    } else if (flag === "--worktree") {
      args.worktree = true;
    } else if (flag === "--evidence" && next) {
      args.evidenceDir = path.resolve(next);
      i++;
    } else if (flag === "--model" && next) {
      args.model = next;
      i++;
    } else if (flag === "--backend" && next) {
      args.backend = next;
      i++;
    }
  }
  return args;
}

async function runHeadlessTask({
  task,
  workspaceRoot = process.cwd(),
  capabilities: rawCaps = {},
  worktree = false,
  evidenceDir = "",
  store = null,
  fetchImpl = fetch,
  dockerExecImpl = null,
  model = "",
  backend = "",
} = {}) {
  const cleanTask = String(task || "").trim();
  if (!cleanTask) {
    return { ok: false, error: "TASK_REQUIRED" };
  }
  const runId = Date.now().toString(36);
  const capabilities = normalizeCapabilities(rawCaps);
  let targetRoot = path.resolve(workspaceRoot);
  let branch = null;

  if (worktree) {
    const wt = createIsolatedWorktree(targetRoot, runId);
    targetRoot = wt.worktreeDir;
    branch = wt.branch;
  }

  const outDir =
    evidenceDir || path.join(targetRoot, ".arkhim", "evidence", `run-${runId}`);
  const logger = new RuntimeLogger({ dir: path.join(outDir, "logs") });

  const headlessStore = store || {
    getApiKey: () => process.env.OPENROUTER_API_KEY || "",
    getMaskedApiKey: () => "",
    getPreferences: () => ({
      backend: backend || process.env.ARKHIM_BACKEND || "openrouter",
      model: model || process.env.ARKHIM_MODEL || "google/gemini-2.5-flash",
      dockerSandbox: capabilities.sandbox === "docker",
      dockerNetworkNone: capabilities.networkNone,
      autoVerify: capabilities.verify !== "none",
      dodEnabled: capabilities.verify === "full",
      maxRunSpendUsd: capabilities.maxCostUsd,
    }),
    setPreferences: () => {},
    getRecentProjects: () => [],
    loadChat: () => [],
    saveChat: () => {},
  };

  const harness = new AgentHarness({
    workspaceRoot: targetRoot,
    store: headlessStore,
    fetchImpl,
    logger,
    dockerExecImpl,
    capabilities,
    skipDockerAutoDetect: true,
  });

  // Headless runs fail-closed on any interactive policy gate
  harness.on("status", () => {
    for (const [nodeId] of harness.pendingGates.entries()) {
      harness.resolveGate(nodeId, "rejected");
    }
  });

  const startedAt = new Date().toISOString();
  const res = await harness.sendPrompt(cleanTask);
  const finishedAt = new Date().toISOString();

  fs.mkdirSync(outDir, { recursive: true });
  const replayFile = path.join(outDir, "replay.jsonl");
  harness.timeline.exportToFile(replayFile);

  const dodOk = harness.lastDodReport
    ? Boolean(harness.lastDodReport.ok)
    : true;
  const ok = Boolean(res?.ok !== false && dodOk);

  const evidence = {
    runId,
    ok,
    task: cleanTask,
    workspaceRoot: targetRoot,
    branch,
    startedAt,
    finishedAt,
    capabilities,
    reply: res?.reply || "",
    error: res?.error || null,
    dodReport: harness.lastDodReport,
    semanticDiff: harness.lastSemanticDiff,
    archDrift: harness.lastArchDrift,
    usage: harness.usageSnapshot(),
    auditChain: logger.verifyAuditChain(),
    replayFile,
    greenCheckpoints: harness.checkpoints.filter((c) => c.verifiedGreen).length,
  };

  const evidenceFile = path.join(outDir, "evidence.json");
  fs.writeFileSync(
    evidenceFile,
    JSON.stringify(evidence, null, 2) + "\n",
    "utf8",
  );

  return {
    ok,
    runId,
    branch,
    workspaceRoot: targetRoot,
    evidenceFile,
    replayFile,
    evidence,
  };
}

module.exports = {
  normalizeCapabilities,
  isPathAllowedByManifest,
  parseHeadlessArgs,
  runHeadlessTask,
};
