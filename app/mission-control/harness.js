// Arkhim Dive — Production-Grade Visual Agent Harness
// Features:
// - Encrypted persistent API key & settings via MissionStore
// - Real SSE streaming (token-by-token text + live tool-call deltas) with JSON fallback
// - 11 coding & preview tools (list_files, search_files, read_file, write_file, edit_file,
//   delete_file, run_command, start_server, stop_server, set_preview, spawn_subagent)
// - Fail-closed security policy on shell commands & file deletes
// - Automatic workspace lookup for 🎯 Pick targets on React/Vite/Next localhost apps
// - Context compaction + instant file checkpoint & Rewind/Undo stack
const fs = require("node:fs");
const path = require("node:path");
const { execFile, execFileSync, spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { createPolicy } = require("./policy");
const { scanTunableParams, applyTunedParamsToSource } = require("./tuner");
const { SkillsManager } = require("./skills");
const { verifyFile } = require("./verifier");
const { analyzeWorkspace } = require("./analyzer");
const { runDefinitionOfDone, formatDodFailurePrompt } = require("./dod");
const {
  loadArchitectureContract,
  saveArchitectureContract,
  evaluateArchitectureDrift,
  computeImpactRadius,
  computeSemanticDiff,
} = require("./arch-guard");
const { TimelineRecorder } = require("./replay");
const { analyzeBehavior } = require("./behavior");
const { lookupSymbol, findSymbolReferences } = require("./analyzer");
const { DiffReviewStore } = require("./workbench-ops");
const {
  DEFAULT_MODEL,
  EXTRA_DESTRUCTIVE_RE,
  SYSTEM_PROMPT,
  TOOLS,
  parseToolArgsResilient,
  safeResolve,
  searchWorkspaceText,
  buildSanitizedChildEnv,
} = require("./harness-tools");
const {
  testProviderConnection,
  fetchLocalModels,
  probeLocalRuntimes,
  streamChatTurn,
} = require("./harness-llm");
const {
  DEFAULT_DOCKER_IMAGE,
  buildDockerServerSpec,
  detectDocker,
  runInDockerSandbox,
} = require("./sandbox");
const { CHOICE_PROFILES, resolveChoiceRoute } = require("./router");

class AgentHarness extends EventEmitter {
  constructor({
    workspaceRoot,
    collector,
    store = null,
    fetchImpl = fetch,
    policy = createPolicy(),
    capturePreviewImpl = null,
    logger = null,
    dockerExecImpl = null,
    previewFetchImpl = null,
    capabilities = null,
    skipDockerAutoDetect = false,
  } = {}) {
    super();
    this.workspaceRoot = path.resolve(workspaceRoot || process.cwd());
    this.collector = collector;
    this.store = store;
    this.fetch = fetchImpl;
    this.policy = policy;
    this.capturePreviewImpl = capturePreviewImpl;
    this.logger = logger;
    this.dockerExecImpl = dockerExecImpl;
    this.previewFetchImpl = previewFetchImpl;
    this.capabilities = capabilities || null;
    this.pendingVisionFrame = null;

    const prefs = store ? store.getPreferences() : {};
    this.apiKey =
      (store ? store.getApiKey() : "") || process.env.OPENROUTER_API_KEY || "";
    this.model = process.env.ARKHIM_MODEL || prefs.model || DEFAULT_MODEL;
    this.backend = prefs.backend || "openrouter";
    this.arkhimChoice = "custom";
    this.arkhimCloudUrl = prefs.arkhimCloudUrl || "https://api.arkhim.dev/v1";
    this.maxRunSpendUsd = Number.isFinite(Number(prefs.maxRunSpendUsd))
      ? Number(prefs.maxRunSpendUsd)
      : 0.3;
    this.lastRoute = null;
    this.localBaseUrl = prefs.localBaseUrl || "http://127.0.0.1:11434/v1";
    this.maxTurns = Number.isFinite(Number(prefs.maxTurns))
      ? Number(prefs.maxTurns)
      : 14;
    this.reasoningEffort = ["off", "low", "medium", "high"].includes(
      prefs.reasoningEffort,
    )
      ? prefs.reasoningEffort
      : "medium";
    this.temperature = Number.isFinite(Number(prefs.temperature))
      ? Number(prefs.temperature)
      : 0.7;
    this.maxTokens = Number.isFinite(Number(prefs.maxTokens))
      ? Number(prefs.maxTokens)
      : 16000;
    this.memoryEnabled = prefs.memoryEnabled !== false;
    this.autoVerify = prefs.autoVerify !== false;
    this.dodEnabled = prefs.dodEnabled !== false;
    this.lastDodReport = null;
    this.lastSemanticDiff = null;
    this.lastArchDrift = null;
    this._runArchBaseline = null;
    this.dockerSandbox =
      prefs.dockerSandbox != null ? Boolean(prefs.dockerSandbox) : false;
    this.dockerImage = prefs.dockerImage || DEFAULT_DOCKER_IMAGE;
    this.dockerNetworkNone = prefs.dockerNetworkNone !== false;
    this._dockerDetectPromise = null;
    if (prefs.dockerSandbox == null && !skipDockerAutoDetect) {
      this._dockerDetectPromise = detectDocker(
        this.dockerExecImpl ? { execFileImpl: this.dockerExecImpl } : {},
      )
        .then((res) => {
          if (
            res?.available &&
            this.store?.getPreferences?.()?.dockerSandbox == null
          ) {
            this.dockerSandbox = true;
          }
        })
        .catch(() => {});
    }
    this.concurrencyLimit = Number.isFinite(Number(prefs.concurrencyLimit))
      ? Number(prefs.concurrencyLimit)
      : 3;
    this.skills = new SkillsManager({ store });
    this.diffReview = new DiffReviewStore();
    this.agentRuns = [];
    this.policyHistory = [];
    this.brokenFiles = new Set();
    this.verification = {
      passed: 0,
      failed: 0,
      autoRepaired: 0,
      recent: [],
    };
    this.activeSubagents = 0;

    this.messages = [{ role: "system", content: SYSTEM_PROMPT }];
    this.chatHistory = [];
    this.swarmMode = false;
    this.running = false;
    this.abortController = null;
    this.childProc = null;
    this.devServerProc = null;
    this.devServerUrl = "";
    this.serverLogs = []; // last 80 lines { stream, text, ts }
    this.pendingGates = new Map();
    this.checkpoints = [];
    this.currentCheckpoint = null;
    this.timeline = new TimelineRecorder();
    this.explainCache = new Map(); // contentHash -> 1-sentence AI summary
    this.usage = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
      lastLatencyMs: 0,
      byModel: {},
    };
    this.restoreChatHistory();
  }

  restoreChatHistory() {
    if (!this.store || !this.memoryEnabled) {
      this.chatHistory = [];
      this.messages = [{ role: "system", content: SYSTEM_PROMPT }];
      return;
    }
    const saved = this.store.loadChat(this.workspaceRoot);
    this.chatHistory = saved;
    this.messages = [{ role: "system", content: SYSTEM_PROMPT }];
    for (const item of saved.slice(-16)) {
      this.messages.push({ role: item.role, content: item.text });
    }
  }

  recordChatMessage(role, text) {
    if (role !== "user" && role !== "assistant") return;
    const clean = String(text || "").trim();
    if (!clean) return;
    this.chatHistory.push({ role, text: clean, ts: Date.now() });
    if (this.chatHistory.length > 40) this.chatHistory.shift();
    if (this.memoryEnabled) {
      this.store?.saveChat(this.workspaceRoot, this.chatHistory);
    }
  }

  getModelUsage(modelId = this.model) {
    const key = String(modelId || this.model || DEFAULT_MODEL);
    if (!this.usage.byModel[key]) {
      this.usage.byModel[key] = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        lastLatencyMs: 0,
      };
    }
    return this.usage.byModel[key];
  }

  usageSnapshot() {
    const active = this.getModelUsage(this.model);
    return {
      ...this.usage,
      activeModel: this.model,
      active: { ...active },
      byModel: { ...this.usage.byModel },
      checkpoints: this.checkpoints.length,
    };
  }

  getApiKeyPreview() {
    if (this.store) return this.store.getMaskedApiKey();
    if (!this.apiKey) return "";
    if (this.apiKey.length <= 10) return "Saved: ••••";
    return `Saved: ${this.apiKey.slice(0, 6)}...${this.apiKey.slice(-4)}`;
  }

  getConfig() {
    return {
      backend: this.backend,
      model: this.model,
      arkhimChoice: this.arkhimChoice,
      arkhimCloudUrl: this.arkhimCloudUrl,
      maxRunSpendUsd: this.maxRunSpendUsd,
      choiceProfiles: CHOICE_PROFILES,
      lastRoute: this.lastRoute,
      localBaseUrl: this.localBaseUrl,
      hasApiKey: Boolean(this.apiKey),
      apiKeyPreview: this.getApiKeyPreview(),
      keyPersisted: Boolean(this.store && this.apiKey),
      swarmMode: Boolean(this.swarmMode),
      maxTurns: this.maxTurns,
      reasoningEffort: this.reasoningEffort,
      temperature: this.temperature,
      maxTokens: this.maxTokens,
      memoryEnabled: this.memoryEnabled,
      autoVerify: this.autoVerify,
      dodEnabled: this.dodEnabled,
      lastDod: this.lastDodReport,
      dockerSandbox: this.dockerSandbox,
      dockerImage: this.dockerImage,
      dockerNetworkNone: this.dockerNetworkNone,
      concurrencyLimit: this.concurrencyLimit,
      checkpoints: this.checkpoints.length,
      devServerUrl: this.devServerUrl,
      serverRunning: Boolean(this.devServerProc),
      serverLogs: this.serverLogs.slice(-40),
      chatHistory: this.chatHistory.slice(-30),
      skills: this.skills.list(this.workspaceRoot),
      usage: this.usageSnapshot(),
      recentProjects: this.store
        ? this.store.getPreferences().recentProjects
        : [],
    };
  }

  configure({
    apiKey,
    model,
    backend,
    arkhimChoice,
    arkhimCloudUrl,
    maxRunSpendUsd,
    localBaseUrl,
    swarmMode,
    maxTurns,
    reasoningEffort,
    temperature,
    maxTokens,
    memoryEnabled,
    autoVerify,
    dodEnabled,
    dockerSandbox,
    dockerImage,
    dockerNetworkNone,
    concurrencyLimit,
  } = {}) {
    if (typeof apiKey === "string") {
      this.apiKey = apiKey.trim();
      this.store?.setApiKey(this.apiKey);
    }
    let modelChanged = false;
    if (typeof model === "string" && model.trim()) {
      const next = model.trim();
      if (next !== this.model) modelChanged = true;
      this.model = next;
    }
    if (
      ["openrouter", "arkhim", "local", "claude", "codex"].includes(backend)
    ) {
      this.backend = backend;
    }
    if (["auto", "eco", "balanced", "high", "custom"].includes(arkhimChoice)) {
      this.arkhimChoice = arkhimChoice;
    }
    if (typeof arkhimCloudUrl === "string" && arkhimCloudUrl.trim()) {
      this.arkhimCloudUrl = arkhimCloudUrl.trim().replace(/\/+$/, "");
    }
    if (Number.isFinite(Number(maxRunSpendUsd))) {
      this.maxRunSpendUsd = Math.min(
        25,
        Math.max(0.05, Math.round(Number(maxRunSpendUsd) * 100) / 100),
      );
    }
    if (typeof localBaseUrl === "string" && localBaseUrl.trim()) {
      this.localBaseUrl = localBaseUrl.trim().replace(/\/+$/, "");
    }
    if (typeof swarmMode === "boolean") {
      this.swarmMode = swarmMode;
    }
    if (Number.isFinite(Number(maxTurns))) {
      this.maxTurns = Math.min(30, Math.max(4, Math.round(Number(maxTurns))));
    }
    if (["off", "low", "medium", "high"].includes(reasoningEffort)) {
      this.reasoningEffort = reasoningEffort;
    }
    if (Number.isFinite(Number(temperature))) {
      this.temperature = Math.min(
        2,
        Math.max(0, Math.round(Number(temperature) * 100) / 100),
      );
    }
    if (Number.isFinite(Number(maxTokens))) {
      this.maxTokens = Math.min(
        64000,
        Math.max(1024, Math.round(Number(maxTokens))),
      );
    }
    if (typeof memoryEnabled === "boolean") {
      this.memoryEnabled = memoryEnabled;
    }
    if (typeof autoVerify === "boolean") {
      this.autoVerify = autoVerify;
    }
    if (typeof dodEnabled === "boolean") {
      this.dodEnabled = dodEnabled;
    }
    if (typeof dockerSandbox === "boolean") {
      this.dockerSandbox = dockerSandbox;
    }
    if (typeof dockerImage === "string" && dockerImage.trim()) {
      this.dockerImage = dockerImage.trim();
    }
    if (typeof dockerNetworkNone === "boolean") {
      this.dockerNetworkNone = dockerNetworkNone;
    }
    if (Number.isFinite(Number(concurrencyLimit))) {
      this.concurrencyLimit = Math.min(
        6,
        Math.max(1, Math.round(Number(concurrencyLimit))),
      );
    }
    this.store?.setPreferences({
      backend: this.backend,
      model: this.model,
      arkhimChoice: this.arkhimChoice,
      arkhimCloudUrl: this.arkhimCloudUrl,
      maxRunSpendUsd: this.maxRunSpendUsd,
      localBaseUrl: this.localBaseUrl,
      maxTurns: this.maxTurns,
      reasoningEffort: this.reasoningEffort,
      temperature: this.temperature,
      maxTokens: this.maxTokens,
      memoryEnabled: this.memoryEnabled,
      autoVerify: this.autoVerify,
      dodEnabled: this.dodEnabled,
      dockerSandbox: this.dockerSandbox,
      dockerImage: this.dockerImage,
      dockerNetworkNone: this.dockerNetworkNone,
      concurrencyLimit: this.concurrencyLimit,
    });
    if (modelChanged) {
      this.emit("usage", this.usageSnapshot());
    }
    return this.getConfig();
  }

  removeApiKey() {
    this.apiKey = "";
    this.store?.setApiKey("");
    return this.getConfig();
  }

  async checkDockerStatus() {
    return detectDocker(
      this.dockerExecImpl ? { execFileImpl: this.dockerExecImpl } : {},
    );
  }

  async testConnection() {
    return testProviderConnection({
      fetchImpl: this.fetch,
      backend: this.backend,
      apiKey: this.apiKey,
      localBaseUrl: this.localBaseUrl,
      arkhimCloudUrl: this.arkhimCloudUrl,
    });
  }

  recordAgentRun(entry) {
    this.agentRuns.unshift(entry);
    if (this.agentRuns.length > 40) this.agentRuns.length = 40;
  }

  detectProjectStack() {
    const hasPkg = fs.existsSync(path.join(this.workspaceRoot, "package.json"));
    const hasCargo = fs.existsSync(path.join(this.workspaceRoot, "Cargo.toml"));
    const hasPy =
      fs.existsSync(path.join(this.workspaceRoot, "requirements.txt")) ||
      fs.existsSync(path.join(this.workspaceRoot, "pyproject.toml"));
    const defaultManager = hasCargo
      ? "cargo"
      : hasPy && !hasPkg
        ? "pip"
        : "npm";
    const detected = [];
    if (hasPkg) detected.push("Node.js (npm)");
    if (hasCargo) detected.push("Rust (cargo)");
    if (hasPy) detected.push("Python (pip)");
    return {
      defaultManager,
      detected,
      hasPackageJson: hasPkg,
      hasCargoToml: hasCargo,
      hasPython: hasPy,
    };
  }

  getDashboardState() {
    const gatedNames = new Set(["delete_file", "run_command", "start_server"]);
    const toolCatalog = TOOLS.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      policyGated: gatedNames.has(t.function.name),
      category: [
        "read_file",
        "write_file",
        "edit_file",
        "replace_lines",
        "delete_file",
      ].includes(t.function.name)
        ? "filesystem"
        : [
              "list_files",
              "search_files",
              "symbol_lookup",
              "find_references",
            ].includes(t.function.name)
          ? "search"
          : ["run_command", "start_server", "stop_server"].includes(
                t.function.name,
              )
            ? "runtime"
            : "orchestration",
    }));
    const memory = this.store
      ? this.store.getMemoryStats()
      : {
          enabled: this.memoryEnabled,
          totalRecords: this.chatHistory.length,
          totalBytes: 0,
          sizeKb: 0,
          sessions: [],
          recentRecords: this.chatHistory.map((c) => ({
            sessionId: "current",
            role: c.role,
            kind: c.role === "user" ? "episodic" : "fact",
            text: c.text,
            ts: c.ts,
          })),
        };
    return {
      tools: toolCatalog,
      policyGatedCount: toolCatalog.filter((t) => t.policyGated).length,
      policyHistory: this.policyHistory.slice(0, 20),
      agentRuns: this.agentRuns.slice(0, 30),
      activeAgents: (this.running ? 1 : 0) + this.activeSubagents,
      concurrencyLimit: this.concurrencyLimit,
      projectStack: this.detectProjectStack(),
      mcpEndpoint: this.collector?.url || "http://127.0.0.1:4789",
      verification: {
        ...this.verification,
        enabled: this.autoVerify,
        dodEnabled: this.dodEnabled,
        lastDod: this.lastDodReport,
        lastArchDrift: this.lastArchDrift,
        lastSemanticDiff: this.lastSemanticDiff,
        recent: this.verification.recent.slice(0, 15),
      },
      timeline: this.timeline.list({ limit: 80 }),
      greenCheckpoints: this.checkpoints
        .filter((cp) => cp.verifiedGreen)
        .map((cp) => ({
          id: cp.id,
          label: cp.label,
          ts: cp.ts,
          files: Array.from(cp.files.keys()),
        })),
      auditChain: this.logger
        ? this.logger.verifyAuditChain()
        : { ok: true, count: 0, intact: true },
      memory,
      config: this.getConfig(),
    };
  }

  getDiagnostics() {
    return {
      generatedAt: new Date().toISOString(),
      app: "arkhim-harness",
      version: "1.0.0",
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      electron: process.versions.electron || null,
      workspaceName: path.basename(this.workspaceRoot),
      backend: this.backend,
      model: this.model,
      hasApiKey: Boolean(this.apiKey),
      toolsCount: TOOLS.length,
      autoVerify: this.autoVerify,
      memoryEnabled: this.memoryEnabled,
      verification: {
        passed: this.verification.passed,
        failed: this.verification.failed,
        autoRepaired: this.verification.autoRepaired,
      },
      usage: {
        totalTokens: this.usage.totalTokens,
        cachedTokens: this.usage.cachedTokens || 0,
        costUsd: Number((this.usage.costUsd || 0).toFixed(6)),
      },
      auditChain: this.logger
        ? this.logger.verifyAuditChain()
        : { ok: true, count: 0, intact: true },
      recentLogs: this.logger ? this.logger.recentLogs(20) : [],
    };
  }

  async detectLocalRuntimes(customBaseUrl = this.localBaseUrl) {
    return probeLocalRuntimes({
      fetchImpl: this.fetch,
      customBaseUrl,
    });
  }

  saveArchitectureContract(opts = {}) {
    const res = saveArchitectureContract(this.workspaceRoot, opts);
    this.lastArchDrift = evaluateArchitectureDrift(
      analyzeWorkspace(this.workspaceRoot),
      res.contract,
    );
    return res;
  }

  checkArchitectureDrift() {
    const contract = loadArchitectureContract(this.workspaceRoot);
    const analysis =
      contract && !contract.invalid
        ? analyzeWorkspace(this.workspaceRoot)
        : null;
    const drift = evaluateArchitectureDrift(analysis, contract);
    this.lastArchDrift = { ...drift, ts: Date.now() };
    this.emit("archDrift", this.lastArchDrift);
    return this.lastArchDrift;
  }

  previewImpactRadius(relPath) {
    const snap = this._runArchBaseline || analyzeWorkspace(this.workspaceRoot);
    return computeImpactRadius(snap, relPath);
  }

  async runDodCheck({ touchedFiles = [], previewUrl = "" } = {}) {
    if (this._dockerDetectPromise) {
      await this._dockerDetectPromise;
    }
    const report = await runDefinitionOfDone({
      workspaceRoot: this.workspaceRoot,
      touchedFiles,
      brokenFiles: Array.from(this.brokenFiles),
      previewUrl: previewUrl || this.devServerUrl || "",
      dockerSandbox: this.dockerSandbox,
      dockerImage: this.dockerImage,
      dockerNetworkNone: this.dockerNetworkNone,
      dockerExecImpl: this.dockerExecImpl,
      fetchImpl: this.previewFetchImpl || globalThis.fetch,
    });
    this.lastDodReport = { ...report, ts: Date.now() };
    this.emit("dod", this.lastDodReport);
    this.timeline.record({
      kind: "dod",
      label: report.ok
        ? `DoD GREEN (${report.passed}/${report.total})`
        : `DoD RED (${report.failed} failed)`,
      detail: report.matrix
        .map((m) => `${m.ok ? "✓" : "✗"} [T${m.tier}] ${m.label}`)
        .join(" | "),
      ok: report.ok,
      checkpointId: this.currentCheckpoint?.id || null,
    });
    this.emit("timeline", this.timeline.list({ limit: 80 }));
    if (report.total > 0) {
      this.collector?.ingest({
        type: "test_run",
        agent: "DoD Gate",
        zone: "tests",
        label: report.ok
          ? `DoD GREEN (${report.passed}/${report.total})`
          : `DoD RED (${report.failed} failed)`,
        detail: report.ok
          ? `All ${report.total} Definition of Done check(s) passed (${report.durationMs}ms)`
          : report.matrix
              .filter((m) => !m.ok)
              .map((m) => `[T${m.tier}] ${m.label}`)
              .join(" · "),
        status: report.ok ? "ok" : "error",
        latencyMs: report.durationMs,
      });
    }
    return this.lastDodReport;
  }

  async runPostEditVerification(fullPath, relPath) {
    if (!this.autoVerify) return { skipped: true, ok: true };
    const check = await verifyFile(fullPath, relPath);
    if (check.skipped) return check;
    const entry = {
      file: relPath,
      ok: Boolean(check.ok),
      engine: check.engine,
      line: check.line ?? null,
      message: check.ok ? "Syntax verified" : check.message,
      durationMs: check.durationMs,
      ts: Date.now(),
    };
    this.verification.recent.unshift(entry);
    if (this.verification.recent.length > 25)
      this.verification.recent.length = 25;

    if (check.ok) {
      this.verification.passed++;
      const wasBroken = this.brokenFiles.has(relPath);
      if (wasBroken) {
        this.brokenFiles.delete(relPath);
        this.verification.autoRepaired++;
      }
      this.collector?.ingest({
        type: "test_run",
        agent: "Auto-Verify Gate",
        file: relPath,
        zone: "tests",
        detail: wasBroken
          ? `AUTO-REPAIRED ✓ (${check.engine} · ${check.durationMs}ms)`
          : `Syntax OK (${check.engine} · ${check.durationMs}ms)`,
        status: "ok",
        latencyMs: check.durationMs,
      });
      return { ...check, autoRepaired: wasBroken };
    }

    this.verification.failed++;
    this.brokenFiles.add(relPath);
    this.collector?.ingest({
      type: "test_run",
      agent: "Auto-Verify Gate",
      file: relPath,
      zone: "tests",
      detail: `SYNTAX ERROR L${check.line || "?"}: ${check.message}`,
      status: "error",
      latencyMs: check.durationMs,
    });
    return check;
  }

  async listLocalModels(baseUrl = this.localBaseUrl) {
    return fetchLocalModels({ fetchImpl: this.fetch, baseUrl });
  }

  resetConversation() {
    this.stop();
    this.messages = [{ role: "system", content: SYSTEM_PROMPT }];
    this.chatHistory = [];
    this.store?.clearChat(this.workspaceRoot);
    return { ok: true };
  }

  setWorkspace(newRoot) {
    this.stop();
    this.stopDevServer();
    this.workspaceRoot = path.resolve(newRoot);
    this.checkpoints = [];
    this.currentCheckpoint = null;
    this.serverLogs = [];
    this.usage = {
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
      lastLatencyMs: 0,
      byModel: {},
    };
    const isOwnHarness = fs.existsSync(
      path.join(this.workspaceRoot, "app", "mission-control", "index.html"),
    );
    if (!isOwnHarness) {
      this.store?.addRecentProject(this.workspaceRoot);
    }
    this.restoreChatHistory();
    return { ok: true, workspaceRoot: this.workspaceRoot };
  }

  killProcessTree(proc) {
    if (!proc || !proc.pid) return;
    if (process.platform === "win32") {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
          stdio: "ignore",
          timeout: 3000,
        });
        return;
      } catch {}
    }
    try {
      proc.kill("SIGTERM");
    } catch {}
  }

  stopDevServer() {
    if (this.devServerProc) {
      const proc = this.devServerProc;
      this.devServerProc = null;
      this.devServerUrl = "";
      this.killProcessTree(proc);
      this.emit("serverLog", {
        stream: "system",
        text: "Dev server stopped cleanly (process tree terminated).",
        running: false,
        ts: Date.now(),
      });
    }
  }

  recordFileBeforeWrite(full, rel) {
    if (!this.currentCheckpoint) return;
    if (this.currentCheckpoint.files.has(rel)) return;
    const existed = fs.existsSync(full);
    const content = existed ? fs.readFileSync(full, "utf8") : null;
    this.currentCheckpoint.files.set(rel, { existed, content });
  }

  undoLastCheckpoint() {
    const cp = this.checkpoints.pop();
    if (!cp) return { ok: false, error: "NO_CHECKPOINTS" };
    const restored = [];
    const removed = [];
    for (const [rel, snap] of cp.files.entries()) {
      const { full } = safeResolve(this.workspaceRoot, rel);
      if (snap.existed) {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, snap.content, "utf8");
        restored.push(rel);
        this.collector?.ingest({
          type: "file_edit",
          agent: "Rewind Engine",
          file: rel,
          detail: `Rewound before "${cp.label.slice(0, 24)}"`,
        });
      } else {
        if (fs.existsSync(full)) fs.unlinkSync(full);
        removed.push(rel);
        restored.push(rel);
      }
    }
    this.emit("usage", {
      ...this.usage,
      checkpoints: this.checkpoints.length,
    });
    return {
      ok: true,
      label: cp.label,
      restored,
      removed,
      checkpoints: this.checkpoints.length,
    };
  }

  rollbackToLastGreenCheckpoint() {
    let greenIdx = -1;
    for (let i = this.checkpoints.length - 1; i >= 0; i--) {
      if (this.checkpoints[i].verifiedGreen) {
        greenIdx = i;
        break;
      }
    }
    if (greenIdx === -1) {
      return { ok: false, error: "NO_GREEN_CHECKPOINT" };
    }
    const targetCp = this.checkpoints[greenIdx];
    const undone = [];
    const restored = new Set();
    const removed = new Set();

    // Unwind every checkpoint strictly after the last verified green checkpoint
    while (this.checkpoints.length - 1 > greenIdx) {
      const cp = this.checkpoints.pop();
      undone.push(cp.id);
      for (const [rel, snap] of cp.files.entries()) {
        const { full } = safeResolve(this.workspaceRoot, rel);
        if (snap.existed) {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, snap.content, "utf8");
          restored.add(rel);
        } else {
          if (fs.existsSync(full)) fs.unlinkSync(full);
          removed.add(rel);
          restored.add(rel);
        }
      }
    }

    // Ensure the green checkpoint's post-run files are intact on disk
    if (targetCp.afterFiles) {
      for (const [rel, content] of targetCp.afterFiles.entries()) {
        const { full } = safeResolve(this.workspaceRoot, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, "utf8");
        restored.add(rel);
      }
    }

    this.brokenFiles.clear();
    const entry = this.timeline.record({
      kind: "rollback",
      label: `Rollback -> Green Checkpoint (${targetCp.id})`,
      detail: `Reverted ${undone.length} checkpoint(s); restored ${restored.size} file(s) to "${targetCp.label.slice(0, 48)}"`,
      ok: true,
      checkpointId: targetCp.id,
    });
    this.emit("timeline", this.timeline.list({ limit: 80 }));
    this.emit("usage", this.usageSnapshot());
    return {
      ok: true,
      checkpointId: targetCp.id,
      label: targetCp.label,
      undoneCount: undone.length,
      restored: Array.from(restored),
      removed: Array.from(removed),
      timelineEntry: entry,
    };
  }

  killSwitch({ rollbackToGreen = false } = {}) {
    this.stop();
    this.stopDevServer();
    for (const [id, resolver] of this.pendingGates.entries()) {
      try {
        resolver("rejected");
      } catch {}
      this.pendingGates.delete(id);
    }
    this.timeline.record({
      kind: "kill_switch",
      label: "Kill-Switch Activated",
      detail: rollbackToGreen
        ? "Halted agent + dev server and rolling back to last green checkpoint."
        : "Halted agent + dev server immediately.",
      ok: true,
    });
    let rollback = null;
    if (rollbackToGreen) {
      rollback = this.rollbackToLastGreenCheckpoint();
    }
    this.emit("timeline", this.timeline.list({ limit: 80 }));
    return { ok: true, halted: true, rollback };
  }

  getTimeline({ kind = null, limit = 150 } = {}) {
    return this.timeline.list({ kind, limit });
  }

  saveWorkspaceFile(relPath, content) {
    try {
      const { full, rel } = safeResolve(this.workspaceRoot, relPath);
      const existed = fs.existsSync(full);
      const prev = existed ? fs.readFileSync(full, "utf8") : null;
      const cp = {
        id: Date.now().toString(36),
        label: `Manual Edit (${rel})`,
        ts: Date.now(),
        files: new Map([[rel, { existed, content: prev }]]),
      };
      fs.mkdirSync(path.dirname(full), { recursive: true });
      const text = String(content ?? "");
      fs.writeFileSync(full, text, "utf8");
      this.checkpoints.push(cp);
      if (this.checkpoints.length > 20) this.checkpoints.shift();
      this.collector?.ingest({
        type: "file_edit",
        agent: "Engineer (Manual)",
        file: rel,
        detail: `Saved ${text.split(/\r?\n/).length} lines`,
      });
      this.emit("usage", this.usageSnapshot());
      return {
        ok: true,
        file: rel,
        lines: text.split(/\r?\n/).length,
        checkpoints: this.checkpoints.length,
      };
    } catch (err) {
      return { ok: false, error: err?.message || "SAVE_FAILED" };
    }
  }

  async saveWorkspaceFileVerified(relPath, content) {
    const res = this.saveWorkspaceFile(relPath, content);
    if (!res.ok) return res;
    if (!this.autoVerify) return { ...res, verified: true, verification: null };
    try {
      const { full, rel } = safeResolve(this.workspaceRoot, relPath);
      const check = await this.runPostEditVerification(full, rel);
      this.logger?.log(check.ok ? "info" : "warn", "manual_save_verify", {
        file: rel,
        ok: check.ok,
        tool: check.tool || "",
        line: check.line || null,
      });
      return {
        ...res,
        verified: Boolean(check.ok),
        verification: check,
      };
    } catch (err) {
      return {
        ...res,
        verified: false,
        verification: { ok: false, error: err?.message || "VERIFY_ERROR" },
      };
    }
  }

  async installPackage({ manager = "npm", pkg = "" } = {}) {
    const cleanPkg = String(pkg || "").trim();
    if (!cleanPkg || !/^[A-Za-z0-9@._/:+-]+$/.test(cleanPkg)) {
      return {
        ok: false,
        error: "INVALID_PACKAGE_NAME",
        detail: "Provide a valid package name (no shell metacharacters).",
      };
    }
    const spec =
      manager === "cargo"
        ? { bin: "cargo", args: ["add", cleanPkg] }
        : manager === "pip"
          ? { bin: "pip", args: ["install", cleanPkg] }
          : {
              bin: process.platform === "win32" ? "npm.cmd" : "npm",
              args: ["install", cleanPkg],
            };
    const t0 = performance.now();
    const res = await new Promise((resolve) => {
      execFile(
        spec.bin,
        spec.args,
        {
          cwd: this.workspaceRoot,
          timeout: 60000,
          maxBuffer: 1024 * 1024,
        },
        (err, stdout, stderr) => {
          resolve({
            ok: !err,
            code: err?.code ?? 0,
            stdout: String(stdout || "").slice(0, 4000),
            stderr: String(stderr || "").slice(0, 3000),
          });
        },
      );
    });
    this.collector?.ingest({
      type: "tool_call",
      agent: "Package Manager",
      tool: `${manager}:${cleanPkg}`,
      zone: "config",
      label: `${manager} +${cleanPkg}`,
      detail: res.ok ? `Installed ${cleanPkg}` : `Install failed (${res.code})`,
      status: res.ok ? "ok" : "error",
      latencyMs: Math.round((performance.now() - t0) * 10) / 10,
    });
    return res;
  }

  scanParams() {
    return scanTunableParams(this.workspaceRoot);
  }

  getBehaviorGraph() {
    const graph = analyzeBehavior(this.workspaceRoot);
    const live = this.collector?.liveTransitions || [];
    const byName = new Map(graph.machines.map((m) => [m.name, m]));

    for (const ev of live) {
      const name = ev.machine || "RuntimeFSM";
      let machine = byName.get(name);
      if (!machine) {
        machine = {
          id: `live:${name}`,
          name,
          kind: "runtime-live",
          file: ev.file || "",
          line: ev.line || 1,
          states: [],
          transitions: [],
        };
        byName.set(name, machine);
        graph.machines.unshift(machine);
      }
      if (ev.fromState && !machine.states.some((s) => s.id === ev.fromState)) {
        machine.states.push({
          id: ev.fromState,
          line: ev.line || 1,
          file: ev.file || machine.file,
        });
      }
      if (ev.toState && !machine.states.some((s) => s.id === ev.toState)) {
        machine.states.push({
          id: ev.toState,
          line: ev.line || 1,
          file: ev.file || machine.file,
        });
      }
      if (
        ev.fromState &&
        ev.toState &&
        !machine.transitions.some(
          (t) => t.from === ev.fromState && t.to === ev.toState,
        )
      ) {
        machine.transitions.push({
          from: ev.fromState,
          to: ev.toState,
          trigger: ev.trigger || "runtime",
          file: ev.file || machine.file,
          line: ev.line || 1,
        });
      }
      machine.activeState = machine.activeState || ev.toState;
    }

    graph.totalMachines = graph.machines.length;
    graph.totalStates = graph.machines.reduce((s, m) => s + m.states.length, 0);
    graph.totalTransitions = graph.machines.reduce(
      (s, m) => s + m.transitions.length,
      0,
    );
    graph.recentTransitions = live.slice(0, 25);
    return graph;
  }

  readWorkspaceFile(relPath) {
    try {
      const { full, rel } = safeResolve(this.workspaceRoot, relPath);
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        return { ok: false, error: "FILE_NOT_FOUND", file: rel };
      }
      const stat = fs.statSync(full);
      if (stat.size > 512 * 1024) {
        return { ok: false, error: "FILE_TOO_LARGE", file: rel };
      }
      const content = fs.readFileSync(full, "utf8");
      return {
        ok: true,
        file: rel,
        lines: content.split(/\r?\n/).length,
        bytes: stat.size,
        content,
      };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || "READ_FAILED",
        file: String(relPath || ""),
      };
    }
  }

  applyTunedParams(updates) {
    const cp = {
      id: Date.now().toString(36),
      label: `Live Tune (${(updates || []).length} params)`,
      ts: Date.now(),
      files: new Map(),
    };
    const res = applyTunedParamsToSource(this.workspaceRoot, updates, {
      onBeforeWrite: (full, rel) => {
        if (cp.files.has(rel)) return;
        const existed = fs.existsSync(full);
        const content = existed ? fs.readFileSync(full, "utf8") : null;
        cp.files.set(rel, { existed, content });
      },
    });
    if (cp.files.size > 0) {
      this.checkpoints.push(cp);
      if (this.checkpoints.length > 20) this.checkpoints.shift();
      for (const rel of res.modifiedFiles) {
        const count = res.applied.filter(
          (a) => a.file === rel && a.changed,
        ).length;
        this.collector?.ingest({
          type: "file_edit",
          agent: "Live Tuner (0 tok)",
          file: rel,
          detail: `Synced ${count} tuned parameter(s) at 0 tokens`,
          added: count,
          removed: count,
        });
      }
      this.emit("usage", this.usageSnapshot());
    }
    return { ...res, checkpoints: this.checkpoints.length };
  }

  compactHistoryIfNeeded() {
    if (this.messages.length <= 24) return;
    const head = this.messages[0];
    const recent = this.messages.slice(-14);
    const middle = this.messages.slice(1, -14);
    const summaryLines = middle
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map(
        (m) =>
          `${m.role}: ${String(m.content || "[tool calls]").slice(0, 140)}`,
      )
      .slice(-8);
    this.messages = [
      head,
      {
        role: "system",
        content: `[COMPACTED EARLIER SESSION SUMMARY]\n${summaryLines.join("\n")}`,
      },
      ...recent,
    ];
  }

  resolveGate(nodeId, decision) {
    const resolver = this.pendingGates.get(nodeId);
    if (resolver) {
      this.pendingGates.delete(nodeId);
      resolver(decision);
      return true;
    }
    return false;
  }

  stop() {
    this.running = false;
    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {}
      this.abortController = null;
    }
    if (this.childProc) {
      try {
        this.childProc.kill();
      } catch {}
      this.childProc = null;
    }
    for (const [id, resolve] of this.pendingGates.entries()) {
      resolve("blocked");
      this.pendingGates.delete(id);
    }
    this.emit("status", { running: false, progress: 0, text: "Stopped" });
  }

  async requireOperatorGate(agentName, label, detail) {
    const ev = this.collector?.ingest({
      type: "policy_block",
      agent: agentName,
      tool: `gate:${label.slice(0, 28)}`,
      zone: "mcp",
      label: label.slice(0, 28),
      detail,
      status: "blocked",
    });
    const nodeId = ev?.targetId || `tool:gate:${label.slice(0, 28)}`;
    const gateEntry = {
      id: nodeId,
      agent: agentName,
      label: label.slice(0, 60),
      detail: String(detail || "").slice(0, 220),
      decision: "pending",
      ts: Date.now(),
    };
    this.policyHistory.unshift(gateEntry);
    if (this.policyHistory.length > 25) this.policyHistory.length = 25;
    this.emit("status", {
      running: true,
      progress: 50,
      text: `Policy Gate paused — review "${label.slice(0, 22)}"`,
    });
    return await new Promise((resolve) => {
      this.pendingGates.set(nodeId, (decision) => {
        gateEntry.decision = decision;
        this.logger?.recordPolicyAudit({
          agent: agentName,
          action: label,
          detail,
          decision,
          workspaceRoot: this.workspaceRoot,
        });
        resolve(decision);
      });
    });
  }

  enrichTargetContext(targetContext) {
    if (!targetContext || typeof targetContext !== "object") return null;
    const enriched = { ...targetContext };
    if (!enriched.file) {
      // Automatically resolve exact symbol definitions first (0-token AST/symbol index),
      // then fall back to workspace text search for React/Vite/Next DOM elements.
      const probes = [
        enriched.id,
        enriched.text && enriched.text.length >= 3 ? enriched.text : "",
        enriched.selector,
      ].filter(Boolean);
      for (const probe of probes) {
        const cleanProbe = String(probe)
          .replace(/^[#.]+/, "")
          .trim();
        if (cleanProbe && /^[A-Za-z_][A-Za-z0-9_]{2,}$/.test(cleanProbe)) {
          const symHits = lookupSymbol(this.workspaceRoot, cleanProbe);
          if (symHits.length > 0) {
            enriched.file = symHits[0].file;
            enriched.line = symHits[0].line;
            enriched.matchedSymbol = symHits[0];
            enriched.matchedSnippet = `${symHits[0].kind} ${symHits[0].symbol}`;
            break;
          }
        }
        const hits = searchWorkspaceText(this.workspaceRoot, probe, "", 5);
        if (hits.length > 0) {
          enriched.file = hits[0].file;
          enriched.line = hits[0].line;
          enriched.matchedSnippet = hits[0].snippet;
          break;
        }
      }
    }
    return enriched;
  }

  async sendPrompt(userText, rawTargetContext = null, attachments = []) {
    const prompt = String(userText || "").trim();
    const validAttachments = Array.isArray(attachments) ? attachments : [];
    if (!prompt && !validAttachments.length)
      return { ok: false, error: "EMPTY_PROMPT" };
    if (this.running) return { ok: false, error: "ALREADY_RUNNING" };

    this.running = true;
    this.currentCheckpoint = {
      id: Date.now().toString(36),
      label: prompt || `Attached ${validAttachments.length} media file(s)`,
      ts: Date.now(),
      files: new Map(),
    };

    const targetContext =
      rawTargetContext?.kind === "subcore" ||
      rawTargetContext?.kind === "transition" ||
      rawTargetContext?.kind === "state"
        ? rawTargetContext
        : this.enrichTargetContext(rawTargetContext);
    const attachNote = validAttachments.length
      ? ` [+${validAttachments.map((a) => a.name).join(", ")}]`
      : "";
    const displayLabel =
      targetContext?.kind === "subcore"
        ? `[SCOPE: ${targetContext.core} › ${targetContext.subCoreName}] ${prompt}${attachNote}`
        : targetContext?.kind === "transition"
          ? `[TRANSITION: ${targetContext.machine} · ${targetContext.fromState} → ${targetContext.toState}] ${prompt}${attachNote}`
          : targetContext?.kind === "state"
            ? `[STATE: ${targetContext.machine} · ${targetContext.state}] ${prompt}${attachNote}`
            : targetContext?.selector
              ? `[TARGET: ${targetContext.selector}] ${prompt}${attachNote}`
              : `${prompt}${attachNote}`;
    this.emit("chat", { role: "user", text: displayLabel, ts: Date.now() });
    this.recordChatMessage("user", displayLabel);

    let modelPrompt =
      prompt || "Analyze the attached media and assist the user.";
    if (this.swarmMode && !targetContext) {
      modelPrompt = `[SWARM MODE ENABLED — PARALLEL EXECUTION REQUIRED]\nDecompose this task into 2-3 independent specialist subtasks (e.g. Frontend Orb, Backend Orb, QA Orb) and call spawn_subagent IN PARALLEL in the same turn so multiple orbs execute simultaneously on the Spatial Map.\n\nUser Request: ${modelPrompt}`;
    }
    if (targetContext?.kind === "subcore") {
      const ctxLines = [
        "[SCOPED ARCHITECTURE SUB-CORE — WORK DIRECTLY ON THESE FILES, DO NOT SEARCH UNRELATED CORES]",
        `Scope: ${targetContext.core} › ${targetContext.subCoreName}`,
      ];
      if (targetContext.summary)
        ctxLines.push(`Summary: ${targetContext.summary}`);
      if (Array.isArray(targetContext.files) && targetContext.files.length) {
        ctxLines.push(
          `Files (${targetContext.files.length}): ${targetContext.files.join(", ")}`,
        );
      }
      if (
        Array.isArray(targetContext.exports) &&
        targetContext.exports.length
      ) {
        ctxLines.push(`Exports: ${targetContext.exports.join(", ")}`);
      }
      if (Array.isArray(targetContext.routes) && targetContext.routes.length) {
        ctxLines.push(`Routes/Tools: ${targetContext.routes.join(", ")}`);
      }
      if (
        Array.isArray(targetContext.outgoing) &&
        targetContext.outgoing.length
      ) {
        ctxLines.push(`Depends On: ${targetContext.outgoing.join(", ")}`);
      }
      ctxLines.push(
        `User Request: ${prompt}\nIf the user is asking an architectural question, explain clearly without modifying files. If requesting a change, use read_file / edit_file directly on this sub-core.`,
      );
      modelPrompt = ctxLines.join("\n");
    } else if (
      targetContext?.kind === "transition" ||
      targetContext?.kind === "state"
    ) {
      const ctxLines = [
        "[SURGICAL STATE-MACHINE BEHAVIOR TARGET — EDIT THIS EXACT LOGIC DIRECTLY]",
        `State Machine: ${targetContext.machine || "Unknown"}`,
      ];
      if (targetContext.kind === "transition") {
        ctxLines.push(
          `Transition: ${targetContext.fromState} → ${targetContext.toState}${targetContext.trigger ? ` (trigger: ${targetContext.trigger})` : ""}`,
        );
      } else {
        ctxLines.push(`State Node: ${targetContext.state}`);
      }
      if (targetContext.file) {
        ctxLines.push(
          `Source File: ${targetContext.file}${targetContext.line ? ` (around line ${targetContext.line})` : ""}`,
        );
      }
      ctxLines.push(
        `User Request: ${prompt}\nUse read_file around the reported line and make a minimal, surgical edit with replace_lines or edit_file. Preserve window.arkhimTrace calls so live transitions stay visible.`,
      );
      modelPrompt = ctxLines.join("\n");
    } else if (targetContext?.kind === "canvas") {
      const ctxLines = [
        "[CANVAS CLICK TARGET SELECTED BY USER — SEE ATTACHED 220x220 CROP IMAGE]",
        `Canvas Element: ${targetContext.selector || "canvas"} (${targetContext.width}x${targetContext.height}px)`,
        `Click Position: (${targetContext.x}px, ${targetContext.y}px) = (${targetContext.xPct}%, ${targetContext.yPct}%)`,
      ];
      if (targetContext.file)
        ctxLines.push(`Source File: ${targetContext.file}`);
      ctxLines.push(
        `User Request: ${prompt}\nInspect the attached visual crop and canvas coordinates, locate the rendering code for that visual object, and edit it surgically.`,
      );
      modelPrompt = ctxLines.join("\n");
    } else if (targetContext) {
      const ctxLines = [
        "[SURGICAL VISUAL TARGET SELECTED BY USER — EDIT DIRECTLY, MINIMIZE SEARCH]",
      ];
      if (targetContext.file) {
        ctxLines.push(
          `Source File: ${targetContext.file}${targetContext.line ? ` (around line ${targetContext.line})` : ""}`,
        );
      }
      if (targetContext.selector)
        ctxLines.push(`CSS Selector: ${targetContext.selector}`);
      if (targetContext.tag) ctxLines.push(`Tag: <${targetContext.tag}>`);
      if (targetContext.text) ctxLines.push(`Text: "${targetContext.text}"`);
      if (targetContext.styles)
        ctxLines.push(`Styles: ${JSON.stringify(targetContext.styles)}`);
      if (targetContext.outerHTML)
        ctxLines.push(
          `HTML Snippet:\n${String(targetContext.outerHTML).slice(0, 800)}`,
        );
      ctxLines.push(
        `User Request: ${prompt}\nUse surgical edit_file on this target and call set_preview if needed.`,
      );
      modelPrompt = ctxLines.join("\n");
    }

    let userContent = modelPrompt;
    if (
      validAttachments.length > 0 &&
      (this.backend === "openrouter" || this.backend === "local")
    ) {
      const parts = [{ type: "text", text: modelPrompt }];
      for (const att of validAttachments) {
        if (att.kind === "image" && att.dataUrl) {
          parts.push({ type: "image_url", image_url: { url: att.dataUrl } });
        } else if (att.kind === "audio" && att.base64) {
          parts.push({
            type: "input_audio",
            input_audio: {
              data: att.base64,
              format: att.format || "wav",
            },
          });
        } else if (att.savedRelPath) {
          parts[0].text += `\n[Attached ${att.kind || "media"} file saved in workspace at: ${att.savedRelPath}]`;
        }
      }
      userContent = parts;
    }

    try {
      if (
        this.backend === "openrouter" ||
        this.backend === "arkhim" ||
        this.backend === "local"
      ) {
        return await this.runOpenRouterLoop(userContent, {
          rawPrompt: prompt,
          targetContext,
          attachments: validAttachments,
        });
      }
      return await this.runCliBridge(modelPrompt, this.backend);
    } catch (err) {
      const msg =
        err?.name === "AbortError"
          ? "Stopped by operator."
          : err?.message || String(err);
      this.emit("chat", { role: "error", text: msg, ts: Date.now() });
      return { ok: false, error: msg };
    } finally {
      if (this.currentCheckpoint && this.currentCheckpoint.files.size > 0) {
        const dodPassed =
          this.lastDodReport &&
          this.lastDodReport.ts >= this.currentCheckpoint.ts
            ? Boolean(this.lastDodReport.ok)
            : this.brokenFiles.size === 0;
        this.currentCheckpoint.verifiedGreen = dodPassed;
        this.currentCheckpoint.afterFiles = new Map();
        for (const rel of this.currentCheckpoint.files.keys()) {
          try {
            const { full } = safeResolve(this.workspaceRoot, rel);
            if (fs.existsSync(full)) {
              this.currentCheckpoint.afterFiles.set(
                rel,
                fs.readFileSync(full, "utf8"),
              );
            }
          } catch {}
        }
        this.checkpoints.push(this.currentCheckpoint);
        if (this.checkpoints.length > 20) this.checkpoints.shift();
        this.timeline.record({
          kind: "checkpoint",
          label: dodPassed
            ? `Green Checkpoint (${this.currentCheckpoint.id})`
            : `Unverified Checkpoint (${this.currentCheckpoint.id})`,
          detail: `${this.currentCheckpoint.files.size} file(s): ${Array.from(this.currentCheckpoint.files.keys()).join(", ")}`,
          ok: dodPassed,
          checkpointId: this.currentCheckpoint.id,
        });
        this.emit("timeline", this.timeline.list({ limit: 80 }));
        this.emit("usage", {
          ...this.usage,
          checkpoints: this.checkpoints.length,
        });
      }
      this.currentCheckpoint = null;
      this.running = false;
      this.abortController = null;
      this.childProc = null;
      this.emit("status", { running: false, progress: 100, text: "Ready" });
    }
  }

  async executeTool(name, args = {}, agentOverride = null) {
    const agentName =
      agentOverride ||
      (this.backend === "openrouter"
        ? `Arkhim (${this.model.split("/").pop()})`
        : this.backend === "local"
          ? `Local (${this.model.split("/").pop()})`
          : `${this.backend.toUpperCase()} CLI`);
    const t0 = performance.now();

    if (
      this.capabilities &&
      ["write_file", "edit_file", "replace_lines", "delete_file"].includes(name)
    ) {
      const allowed = this.capabilities.allowedWritePaths;
      if (Array.isArray(allowed) && allowed.length > 0 && args.path) {
        const normTarget = String(args.path)
          .replace(/\\/g, "/")
          .replace(/^\.\/+/, "")
          .replace(/^\/+/, "");
        const permitted = allowed.some((prefix) => {
          const clean = prefix.endsWith("/") ? prefix : `${prefix}/`;
          return normTarget === prefix || normTarget.startsWith(clean);
        });
        if (!permitted) {
          return {
            ok: false,
            error: "CAPABILITY_PATH_DENIED",
            path: normTarget,
            allowedWritePaths: allowed,
          };
        }
      }
    }

    if (
      this.capabilities &&
      this.capabilities.allowShell === false &&
      ["run_command", "start_server"].includes(name)
    ) {
      return {
        ok: false,
        error: "CAPABILITY_SHELL_DISABLED",
        detail: "Shell execution is disabled by the capability manifest.",
      };
    }

    if (name === "list_files") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.dir || "");
      const skip = new Set([".git", "node_modules", "dist", ".next"]);
      const out = [];
      const walk = (d, prefix, depth) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (skip.has(e.name) || e.name.startsWith(".env")) continue;
          const p = prefix ? `${prefix}/${e.name}` : e.name;
          out.push(e.isDirectory() ? `${p}/` : p);
          if (out.length >= 120) return;
          if (args.recursive && e.isDirectory() && depth < 2) {
            walk(path.join(d, e.name), p, depth + 1);
          }
        }
      };
      walk(full, "", 0);
      this.collector?.ingest({
        type: "file_read",
        agent: agentName,
        file: rel || "workspace",
        zone: "config",
        detail: `Listed ${out.length} entries`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return { ok: true, dir: rel || ".", entries: out };
    }

    if (name === "search_files") {
      const hits = searchWorkspaceText(
        this.workspaceRoot,
        args.query,
        args.dir || "",
        25,
      );
      this.collector?.ingest({
        type: "file_read",
        agent: agentName,
        file: hits[0]?.file || "search",
        zone: hits[0] ? undefined : "backend",
        label: `search: ${String(args.query || "").slice(0, 16)}`,
        detail: `Found ${hits.length} matches`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return { ok: true, query: args.query, count: hits.length, hits };
    }

    if (name === "symbol_lookup") {
      const defs = lookupSymbol(this.workspaceRoot, args.query);
      this.collector?.ingest({
        type: "file_read",
        agent: agentName,
        file: defs[0]?.file || "workspace",
        detail: `Symbol "${String(args.query).slice(0, 24)}" → ${defs.length} def(s)`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return { ok: true, definitions: defs };
    }

    if (name === "find_references") {
      const refs = findSymbolReferences(this.workspaceRoot, args.symbol);
      this.collector?.ingest({
        type: "file_read",
        agent: agentName,
        file: refs[0]?.file || "workspace",
        detail: `Refs "${String(args.symbol).slice(0, 24)}" → ${refs.length} match(es)`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return { ok: true, references: refs };
    }

    if (name === "capture_preview") {
      if (typeof this.capturePreviewImpl !== "function") {
        return {
          ok: false,
          error: "PREVIEW_CAPTURE_UNAVAILABLE",
          hint: "Live Visual Viewport capture is only available in desktop Electron mode.",
        };
      }
      const cap = await this.capturePreviewImpl(String(args.reason || ""));
      if (!cap?.ok || !cap.dataUrl) {
        return {
          ok: false,
          error: cap?.error || "CAPTURE_FAILED",
        };
      }
      this.pendingVisionFrame = {
        dataUrl: cap.dataUrl,
        reason: String(args.reason || "Visual self-check"),
        url: cap.url || "",
        width: cap.width || 0,
        height: cap.height || 0,
      };
      this.collector?.ingest({
        type: "tool_call",
        agent: agentName,
        tool: "vision:capture_preview",
        zone: "frontend",
        label: "Self-Vision Snap",
        detail: `Captured ${cap.width || "?"}x${cap.height || "?"} live viewport PNG`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return {
        ok: true,
        captured: true,
        width: cap.width || 0,
        height: cap.height || 0,
        url: cap.url || "",
        note: "Live screenshot attached as the next vision message. Inspect it carefully for clipping, layout overlap, or blank rendering.",
      };
    }

    if (name === "read_file") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.path);
      const allLines = fs.readFileSync(full, "utf8").split(/\r?\n/);
      const start = Math.max(1, Number(args.start_line) || 1);
      const end = Math.min(
        allLines.length,
        Number(args.end_line) || start + 299,
      );
      const numbered = allLines
        .slice(start - 1, end)
        .map((line, i) => `${start + i}: ${line}`)
        .join("\n");
      this.collector?.ingest({
        type: "file_read",
        agent: agentName,
        file: rel,
        detail: `Read L${start}-${end} of ${allLines.length}`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return {
        ok: true,
        path: rel,
        total_lines: allLines.length,
        start_line: start,
        end_line: end,
        content: numbered.slice(0, 26000),
      };
    }

    if (name === "write_file") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.path);
      this.recordFileBeforeWrite(full, rel);
      const existedBefore = fs.existsSync(full);
      const beforeText = existedBefore ? fs.readFileSync(full, "utf8") : null;
      const prevLines = beforeText ? beforeText.split(/\r?\n/).length : 0;
      const content = String(args.content ?? "");
      const nextLines = content.split(/\r?\n/).length;
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
      this.diffReview.recordChange(rel, beforeText, content);
      this.emit("diffs", this.diffReview.list());
      const added = Math.max(0, nextLines - prevLines) || nextLines;
      const removed = Math.max(0, prevLines - nextLines);
      const check = await this.runPostEditVerification(full, rel);
      this.collector?.ingest({
        type: "file_edit",
        agent: agentName,
        file: rel,
        detail: check.ok
          ? `Wrote ${nextLines} lines${check.skipped ? "" : " · verified ✓"}`
          : `Wrote ${nextLines} lines · SYNTAX ERROR L${check.line || "?"}`,
        status: check.ok ? "ok" : "error",
        skipReload: !check.ok,
        added,
        removed,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      if (!check.ok) {
        return {
          ok: true,
          path: rel,
          lines: nextLines,
          verified: false,
          verificationError: {
            engine: check.engine,
            line: check.line,
            message: check.message,
          },
          repairHint: `DETERMINISTIC VERIFY FAILED on ${rel}${check.line ? ` line ${check.line}` : ""}: ${check.message}. Fix this immediately using replace_lines or edit_file before finishing.`,
        };
      }
      const impact = this.previewImpactRadius(rel);
      if (impact.directDependents.length > 0) {
        this.emit("impact", impact);
      }
      return {
        ok: true,
        path: rel,
        lines: nextLines,
        verified: true,
        autoRepaired: Boolean(check.autoRepaired),
        ...(impact.directDependents.length > 0 ? { impactRadius: impact } : {}),
      };
    }

    if (name === "edit_file") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.path);
      const original = fs.readFileSync(full, "utf8");
      const target = String(args.target ?? "");
      const replacement = String(args.replacement ?? "");
      if (!target) return { ok: false, error: "EMPTY_TARGET", path: rel };
      const occurrences = original.split(target).length - 1;
      if (occurrences === 0) {
        return {
          ok: false,
          error: "TARGET_SNIPPET_NOT_FOUND",
          hint: "Call read_file to inspect line numbers, then use replace_lines(path, start_line, end_line, replacement) or edit_file with exact whitespace.",
          path: rel,
        };
      }
      if (occurrences > 1 && !args.replace_all) {
        return {
          ok: false,
          error: "AMBIGUOUS_MULTIPLE_MATCHES",
          occurrences,
          hint: "Include more surrounding lines, set replace_all: true, or use replace_lines(path, start_line, end_line, replacement).",
          path: rel,
        };
      }
      this.recordFileBeforeWrite(full, rel);
      const updated = args.replace_all
        ? original.split(target).join(replacement)
        : original.replace(target, replacement);
      fs.writeFileSync(full, updated, "utf8");
      this.diffReview.recordChange(rel, original, updated);
      this.emit("diffs", this.diffReview.list());
      const added = replacement.split(/\r?\n/).length;
      const removed = target.split(/\r?\n/).length;
      const check = await this.runPostEditVerification(full, rel);
      this.collector?.ingest({
        type: "file_edit",
        agent: agentName,
        file: rel,
        detail: check.ok
          ? `Surgical edit (+${added}/-${removed})${check.skipped ? "" : " · verified ✓"}`
          : `Surgical edit · SYNTAX ERROR L${check.line || "?"}`,
        status: check.ok ? "ok" : "error",
        skipReload: !check.ok,
        added,
        removed,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      if (!check.ok) {
        return {
          ok: true,
          path: rel,
          replaced: args.replace_all ? occurrences : 1,
          verified: false,
          verificationError: {
            engine: check.engine,
            line: check.line,
            message: check.message,
          },
          repairHint: `DETERMINISTIC VERIFY FAILED on ${rel}${check.line ? ` line ${check.line}` : ""}: ${check.message}. Fix this immediately using replace_lines or edit_file.`,
        };
      }
      return {
        ok: true,
        path: rel,
        replaced: args.replace_all ? occurrences : 1,
        verified: true,
        autoRepaired: Boolean(check.autoRepaired),
      };
    }

    if (name === "replace_lines") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.path);
      if (!fs.existsSync(full)) {
        return { ok: false, error: "FILE_NOT_FOUND", path: rel };
      }
      const original = fs.readFileSync(full, "utf8");
      const eol = original.includes("\r\n") ? "\r\n" : "\n";
      const lines = original.split(/\r?\n/);
      const start = Math.max(1, Math.floor(Number(args.start_line) || 0));
      const end = Math.floor(Number(args.end_line) || 0);
      if (start < 1 || end < start || start > lines.length) {
        return {
          ok: false,
          error: "INVALID_LINE_RANGE",
          total_lines: lines.length,
          hint: `Provide valid 1-based start_line <= end_line within 1..${lines.length}.`,
          path: rel,
        };
      }
      const clampedEnd = Math.min(lines.length, end);
      const repStr = String(args.replacement ?? "");
      const repLines = repStr === "" ? [] : repStr.split(/\r?\n/);
      this.recordFileBeforeWrite(full, rel);
      const nextLines = [
        ...lines.slice(0, start - 1),
        ...repLines,
        ...lines.slice(clampedEnd),
      ];
      const nextContent = nextLines.join(eol);
      fs.writeFileSync(full, nextContent, "utf8");
      this.diffReview.recordChange(rel, original, nextContent);
      this.emit("diffs", this.diffReview.list());
      const removed = clampedEnd - start + 1;
      const added = repLines.length;
      const check = await this.runPostEditVerification(full, rel);
      this.collector?.ingest({
        type: "file_edit",
        agent: agentName,
        file: rel,
        detail: check.ok
          ? `Replaced L${start}-${clampedEnd} (+${added}/-${removed})${check.skipped ? "" : " · verified ✓"}`
          : `Replaced L${start}-${clampedEnd} · SYNTAX ERROR L${check.line || "?"}`,
        status: check.ok ? "ok" : "error",
        skipReload: !check.ok,
        added,
        removed,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      if (!check.ok) {
        return {
          ok: true,
          path: rel,
          start_line: start,
          end_line: clampedEnd,
          total_lines: nextLines.length,
          verified: false,
          verificationError: {
            engine: check.engine,
            line: check.line,
            message: check.message,
          },
          repairHint: `DETERMINISTIC VERIFY FAILED on ${rel}${check.line ? ` line ${check.line}` : ""}: ${check.message}. Repair line ${check.line || start} now with replace_lines.`,
        };
      }
      return {
        ok: true,
        path: rel,
        start_line: start,
        end_line: clampedEnd,
        total_lines: nextLines.length,
        verified: true,
        autoRepaired: Boolean(check.autoRepaired),
      };
    }

    if (name === "delete_file") {
      const { full, rel } = safeResolve(this.workspaceRoot, args.path);
      if (!fs.existsSync(full))
        return { ok: false, error: "FILE_NOT_FOUND", path: rel };
      const decision = await this.requireOperatorGate(
        agentName,
        `delete ${rel}`,
        `Agent requested deleting workspace file: ${rel}`,
      );
      if (decision !== "allowed") {
        return { ok: false, error: "POLICY_BLOCKED_BY_OPERATOR", path: rel };
      }
      const beforeDel = fs.readFileSync(full, "utf8");
      this.recordFileBeforeWrite(full, rel);
      fs.unlinkSync(full);
      this.diffReview.recordChange(rel, beforeDel, null, { deleted: true });
      this.emit("diffs", this.diffReview.list());
      this.collector?.ingest({
        type: "file_edit",
        agent: agentName,
        file: rel,
        detail: "Deleted file (operator approved)",
        removed: 1,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return { ok: true, deleted: rel };
    }

    if (name === "start_server") {
      const cmd = String(args.command || "").trim();
      const readyUrl = String(args.ready_url || "").trim();
      if (
        !cmd ||
        !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(readyUrl)
      ) {
        return {
          ok: false,
          error: "INVALID_SERVER_CONFIG",
          detail: "Provide command and a localhost/127.0.0.1 ready_url.",
        };
      }
      const policyCheck = this.policy.checkAction({
        action: "type_text",
        text: cmd,
        value: cmd,
      });
      if (!policyCheck.ok || EXTRA_DESTRUCTIVE_RE.test(cmd)) {
        const decision = await this.requireOperatorGate(
          agentName,
          cmd,
          `Blocked server command: ${cmd}`,
        );
        if (decision !== "allowed") {
          return { ok: false, error: "POLICY_BLOCKED_BY_OPERATOR" };
        }
      }
      this.stopDevServer();
      this.serverLogs = [];
      if (this._dockerDetectPromise) {
        await this._dockerDetectPromise;
      }
      let proc;
      let sandboxedServer = false;
      if (this.dockerSandbox) {
        const probe = await detectDocker(
          this.dockerExecImpl ? { execFileImpl: this.dockerExecImpl } : {},
        );
        if (!probe?.available) {
          return {
            ok: false,
            sandboxed: true,
            error: "DOCKER_DAEMON_UNAVAILABLE",
            detail:
              probe?.detail ||
              "Docker sandbox is enabled, but Docker daemon is unavailable. Refusing to start unsandboxed host server.",
          };
        }
        const spec = buildDockerServerSpec({
          workspaceRoot: this.workspaceRoot,
          command: cmd,
          readyUrl,
          image: this.dockerImage,
        });
        proc = spawn(spec.bin, spec.args, {
          cwd: this.workspaceRoot,
          env: buildSanitizedChildEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        });
        sandboxedServer = true;
      } else {
        const shell = process.platform === "win32" ? "powershell.exe" : "sh";
        const shellArgs =
          process.platform === "win32"
            ? ["-NoProfile", "-Command", cmd]
            : ["-c", cmd];
        proc = spawn(shell, shellArgs, {
          cwd: this.workspaceRoot,
          env: buildSanitizedChildEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        });
      }
      this.devServerProc = proc;
      this.devServerUrl = readyUrl;

      const pushServerLog = (stream, chunk) => {
        const text = String(chunk || "").trimEnd();
        if (!text) return;
        for (const line of text.split(/\r?\n/).slice(-12)) {
          if (!line.trim()) continue;
          const entry = {
            stream,
            text: line.slice(0, 400),
            running: Boolean(this.devServerProc),
            ts: Date.now(),
          };
          this.serverLogs.push(entry);
          if (this.serverLogs.length > 80) this.serverLogs.shift();
          this.emit("serverLog", entry);
        }
      };

      pushServerLog("system", `Starting server: ${cmd} (${readyUrl})`);
      proc.stdout?.on("data", (c) => pushServerLog("stdout", c));
      proc.stderr?.on("data", (c) => pushServerLog("stderr", c));
      proc.on("exit", (code) => {
        if (this.devServerProc === proc) {
          this.devServerProc = null;
          pushServerLog(
            code === 0 ? "system" : "stderr",
            `Dev server exited with code ${code ?? 0}`,
          );
        }
      });

      // Wait briefly for server port to bind
      await new Promise((r) => setTimeout(r, 1400));
      this.collector?.ingest({
        type: "tool_call",
        agent: agentName,
        tool: "server:start",
        zone: "backend",
        label: "Dev Server",
        detail: `${cmd} → ${readyUrl}`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      this.emit("preview", { url: readyUrl });
      return {
        ok: true,
        sandboxed: sandboxedServer,
        url: readyUrl,
        pid: proc.pid,
        recentLogs: this.serverLogs.slice(-8).map((l) => l.text),
      };
    }

    if (name === "stop_server") {
      this.stopDevServer();
      return { ok: true, stopped: true };
    }

    if (name === "spawn_subagent") {
      const role = String(args.role || "Specialist Orb").slice(0, 22);
      const task = String(args.task || "").trim();
      if (!task) return { ok: false, error: "EMPTY_SUBAGENT_TASK" };
      this.collector?.ingest({
        type: "agent_spawn",
        agent: role,
        agentRole: "Parallel Subagent",
      });
      return await this.runSubagentLoop(role, task);
    }

    if (name === "set_preview") {
      let url = args.url ? String(args.url).trim() : "";
      if (
        url &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)
      ) {
        return {
          ok: false,
          error: "EXTERNAL_PREVIEW_URL_BLOCKED",
          detail: "Model set_preview only allows localhost/127.0.0.1 URLs.",
        };
      }
      if (!url && args.html_file) {
        const { rel } = safeResolve(this.workspaceRoot, args.html_file);
        const port = this.collector?.port || 4789;
        const tok = this.collector?.token
          ? `&token=${encodeURIComponent(this.collector.token)}`
          : "";
        url = `http://127.0.0.1:${port}/preview/${encodeURI(rel)}?v=${Date.now()}${tok}`;
      }
      if (!url) return { ok: false, error: "Provide html_file or url" };
      const safeDetailUrl = url.replace(/([?&]token=)[^&]+/i, "$1[REDACTED]");
      this.collector?.ingest({
        type: "tool_call",
        agent: agentName,
        tool: "preview:load",
        zone: "frontend",
        label: "Live Viewport",
        detail: `Loaded ${safeDetailUrl}`,
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      this.emit("preview", { url });
      return { ok: true, url: safeDetailUrl };
    }

    if (name === "run_command") {
      const cmd = String(args.command || "").trim();
      const check = this.policy.checkAction({
        action: "type_text",
        text: cmd,
        value: cmd,
      });
      if (!check.ok || EXTRA_DESTRUCTIVE_RE.test(cmd)) {
        const decision = await this.requireOperatorGate(
          agentName,
          cmd,
          `${check.error || "DESTRUCTIVE_COMMAND"}: ${cmd}`,
        );
        if (decision !== "allowed") {
          return {
            ok: false,
            error: "POLICY_BLOCKED_BY_OPERATOR",
            command: cmd,
          };
        }
      }
      if (this._dockerDetectPromise) {
        await this._dockerDetectPromise;
      }

      const timeout = Math.min(
        60000,
        Math.max(3000, Number(args.timeout_ms) || 20000),
      );
      let out;
      if (this.dockerSandbox) {
        out = await runInDockerSandbox({
          workspaceRoot: this.workspaceRoot,
          command: cmd,
          image: this.dockerImage,
          networkNone: this.dockerNetworkNone,
          timeoutMs: timeout,
          ...(this.dockerExecImpl ? { execFileImpl: this.dockerExecImpl } : {}),
        });
      } else {
        const shell = process.platform === "win32" ? "powershell.exe" : "sh";
        const shellArgs =
          process.platform === "win32"
            ? ["-NoProfile", "-Command", cmd]
            : ["-c", cmd];
        out = await new Promise((resolve) => {
          execFile(
            shell,
            shellArgs,
            {
              cwd: this.workspaceRoot,
              env: buildSanitizedChildEnv(),
              timeout,
              maxBuffer: 512 * 1024,
            },
            (err, stdout, stderr) => {
              resolve({
                ok: !err,
                sandboxed: false,
                code: err?.code ?? 0,
                stdout: String(stdout || "").slice(0, 6000),
                stderr: String(stderr || "").slice(0, 3000),
              });
            },
          );
        });
      }
      const isTest = /\btest\b|pytest|vitest|jest/i.test(cmd);
      this.collector?.ingest({
        type: isTest ? "test_run" : "tool_call",
        agent: agentName,
        tool: `${out.sandboxed ? "docker:" : "cmd:"}${cmd.slice(0, 26)}`,
        zone: isTest ? "tests" : "mcp",
        label: cmd.slice(0, 24),
        detail: out.ok
          ? out.sandboxed
            ? `Docker (${out.image}) succeeded`
            : "Command succeeded"
          : `Exit ${out.code}${out.error ? ` · ${out.error}` : ""}`,
        status: out.ok ? "ok" : "error",
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return out;
    }

    if (name === "install_skill") {
      const decision = await this.requireOperatorGate(
        agentName,
        `install_skill:${String(args.name || "").slice(0, 48)}`,
        `Approve installing custom skill "${String(args.name || "").slice(0, 48)}" into system prompt?`,
      );
      if (decision !== "allowed") {
        return { ok: false, error: "SKILL_INSTALL_REJECTED_BY_OPERATOR" };
      }
      const res = this.skills.installCustomSkill({
        name: args.name,
        content: args.content,
      });
      this.collector?.ingest({
        type: "tool_call",
        agent: agentName,
        tool: "install_skill",
        zone: "mcp",
        label: `skill+${String(args.name || "").slice(0, 18)}`,
        detail: res.ok ? `Installed ${res.id}` : res.error || "Failed",
        status: res.ok ? "ok" : "error",
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return res;
    }

    if (name === "uninstall_skill") {
      const res = this.skills.uninstallCustomSkill(args.id_or_name);
      this.collector?.ingest({
        type: "tool_call",
        agent: agentName,
        tool: "uninstall_skill",
        zone: "mcp",
        label: `skill-${String(args.id_or_name || "").slice(0, 18)}`,
        detail: res.ok ? `${res.action}: ${res.id}` : res.error || "Failed",
        status: res.ok ? "ok" : "error",
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      return res;
    }

    return { ok: false, error: `UNKNOWN_TOOL: ${name}` };
  }

  async callOpenRouterTurn(
    messages,
    tools,
    streamChat = false,
    routeOverride = null,
  ) {
    this.abortController = new AbortController();
    let activeModel = routeOverride?.model || this.model;
    const activeEffort = routeOverride?.reasoningEffort || this.reasoningEffort;
    const runTurn = (modelId) =>
      streamChatTurn({
        fetchImpl: this.fetch,
        signal: this.abortController.signal,
        backend: this.backend,
        localBaseUrl: this.localBaseUrl,
        arkhimCloudUrl: this.arkhimCloudUrl,
        apiKey: this.apiKey,
        model: modelId,
        temperature: this.temperature,
        maxTokens: this.maxTokens,
        reasoningEffort: activeEffort,
        arkhimTier: routeOverride?.tier || "",
        messages,
        tools,
        streamChat,
        emit: (ev, data) => this.emit(ev, data),
      });

    let turnRes;
    try {
      turnRes = await runTurn(activeModel);
    } catch (err) {
      const fallback =
        routeOverride?.fallbackModel &&
        routeOverride.fallbackModel !== activeModel
          ? routeOverride.fallbackModel
          : this.model && this.model !== activeModel
            ? this.model
            : null;
      const retryable =
        fallback &&
        err?.name !== "AbortError" &&
        /HTTP (400|404|429|500|502|503)|Empty response/i.test(
          String(err?.message || ""),
        );
      if (!retryable) throw err;
      activeModel = fallback;
      this.logger?.log("warn", "model_failover", {
        from: routeOverride?.model || this.model,
        to: activeModel,
        reason: String(err?.message || "").slice(0, 140),
      });
      this.emit("status", {
        running: true,
        progress: 25,
        text: `FAILOVER → ${activeModel.split("/").pop()}`,
      });
      turnRes = await runTurn(activeModel);
    }
    const { message, usage, latencyMs } = turnRes;

    const modelBucket = this.getModelUsage(activeModel);
    if (usage) {
      const pTok = Number(usage.prompt_tokens || 0);
      const cTok = Number(usage.completion_tokens || 0);
      const tTok = Number(usage.total_tokens || pTok + cTok);
      const cachedTok = Number(
        usage.prompt_tokens_details?.cached_tokens ||
          usage.cache_read_input_tokens ||
          0,
      );
      const cost = Number.isFinite(Number(usage.cost)) ? Number(usage.cost) : 0;

      this.usage.promptTokens += pTok;
      this.usage.completionTokens += cTok;
      this.usage.totalTokens += tTok;
      this.usage.cachedTokens = (this.usage.cachedTokens || 0) + cachedTok;
      this.usage.costUsd += cost;

      modelBucket.promptTokens += pTok;
      modelBucket.completionTokens += cTok;
      modelBucket.totalTokens += tTok;
      modelBucket.cachedTokens = (modelBucket.cachedTokens || 0) + cachedTok;
      modelBucket.costUsd += cost;
    }
    this.usage.lastLatencyMs = latencyMs;
    modelBucket.lastLatencyMs = latencyMs;
    this.emit("usage", this.usageSnapshot());

    if (!message.tool_calls.length) delete message.tool_calls;
    return message;
  }

  async runOpenRouterLoop(prompt, routeMeta = {}) {
    if (
      (this.backend === "openrouter" || this.backend === "arkhim") &&
      !this.apiKey
    ) {
      throw new Error(
        this.backend === "arkhim"
          ? "Missing ARKHIM Credits token. Open Runtime Settings to paste your token or top up credits, or switch to Local Models."
          : "Missing OpenRouter API key. Open Runtime Settings to save your OPENROUTER_API_KEY, or switch to Local Models (Ollama / LM Studio).",
      );
    }
    this.compactHistoryIfNeeded();
    let consecutiveVerifyErrors = 0;
    let activeRoute = resolveChoiceRoute({
      choice: this.arkhimChoice,
      backend: this.backend,
      customModel: this.model,
      customEffort: this.reasoningEffort,
      prompt: routeMeta.rawPrompt || (typeof prompt === "string" ? prompt : ""),
      targetContext: routeMeta.targetContext || null,
      attachments: routeMeta.attachments || [],
      consecutiveErrors: 0,
    });
    this.lastRoute = activeRoute;
    // Refresh system prompt with currently active Skills + Local-First guidance
    const skillsBlock = this.skills.buildActivePromptBlock(this.workspaceRoot);
    const localHint =
      this.backend === "local"
        ? "\n\n[LOCAL-MODEL DISCIPLINE]\n- You are running on a local model runtime. Prefer read_file(start_line, end_line) + replace_lines(path, start_line, end_line, replacement) for reliable surgical edits.\n- Every write/edit is checked by a deterministic syntax verifier: if verified:false is returned, immediately fix the exact line reported before finishing."
        : "";
    this.messages[0] = {
      role: "system",
      content: SYSTEM_PROMPT + skillsBlock + localHint,
    };
    // Fast surgical context injection for "Fix this runtime error in <file> line <N>"
    // Avoids dragging 45k+ tokens of old build history into a 1-line bugfix and gives the exact lines immediately!
    const runtimeErrMatch = String(prompt || "").match(
      /^Fix this runtime error in ([^\s:]+) line (\d+):/i,
    );
    if (runtimeErrMatch) {
      const errFile = runtimeErrMatch[1];
      const errLine = Math.max(1, Number(runtimeErrMatch[2]) || 1);
      try {
        const { full, rel } = safeResolve(this.workspaceRoot, errFile);
        if (fs.existsSync(full)) {
          const all = fs.readFileSync(full, "utf8").split(/\r?\n/);
          const from = Math.max(1, errLine - 30);
          const to = Math.min(all.length, errLine + 30);
          const snippet = all
            .slice(from - 1, to)
            .map((l, i) => `${from + i}: ${l}`)
            .join("\n");
          // Trim stale multi-turn build history so the fix starts lean (~2k tokens instead of 50k+)
          this.messages = [this.messages[0]];
          prompt = `${prompt}\n\n[AUTO-ATTACHED CODE SNIPPET: ${rel} lines ${from}-${to}]\n\`\`\`\n${snippet}\n\`\`\`\nApply the minimal surgical fix directly using replace_lines or edit_file (max 1-2 tool calls).`;
        }
      } catch {}
    }

    this.messages.push({ role: "user", content: prompt });
    const agentName =
      this.backend === "local"
        ? `Local (${this.model.split("/").pop()})`
        : `Arkhim (${this.model.split("/").pop()})`;
    this.collector?.ingest({
      type: "agent_spawn",
      agent: agentName,
      agentRole:
        this.backend === "local" ? "Local Model Harness" : "OpenRouter Harness",
    });

    const maxTurns = this.maxTurns || 14;
    let finalText = "";
    const runId = `run_${Date.now().toString(36)}`;
    const runStart = Date.now();
    const startTokens = this.usage.totalTokens;
    const startCost = this.usage.costUsd;
    const toolsUsed = new Set();
    const filesTouched = new Set();
    const runRecord = {
      id: runId,
      agent: agentName,
      model: this.model,
      role: "Primary Harness",
      task: String(prompt || "").slice(0, 160),
      status: "Running",
      startedAt: runStart,
      durationMs: 0,
      tokens: 0,
      costUsd: 0,
      tools: [],
      files: [],
      error: "",
    };
    this.recordAgentRun(runRecord);

    try {
      this._runArchBaseline = analyzeWorkspace(this.workspaceRoot);
      let completedNaturally = false;
      let autoNudges = 0;
      let dodRepairAttempts = 0;
      let writeTurns = 0;
      let previewEmitted = false;
      let noWriteStreak = 0;
      let loopWarned = false;
      const seenTurnSigs = new Set();
      for (let turn = 0; turn < maxTurns; turn++) {
        if (!this.running) break;
        const runSpendSoFar = Math.max(0, this.usage.costUsd - startCost);
        if (this.maxRunSpendUsd > 0 && runSpendSoFar >= this.maxRunSpendUsd) {
          const capMsg = `Safety Spend Cap reached ($${runSpendSoFar.toFixed(3)} / $${this.maxRunSpendUsd.toFixed(2)}). Stopped automatically to protect your balance — click Continue to resume or raise Max Run Spend in Runtime Settings.`;
          this.emit("chat", {
            role: "assistant",
            text: capMsg,
            canContinue: true,
            ts: Date.now(),
          });
          finalText = capMsg;
          completedNaturally = true;
          break;
        }
        const pct = Math.min(92, Math.round(14 + (turn / maxTurns) * 78));
        this.emit("status", {
          running: true,
          progress: pct,
          text: `STEP ${turn + 1}/${maxTurns} · ${activeRoute.tier.toUpperCase()} · ${pct}%`,
        });

        const compactedMessages = compactMessagesForTurn(this.messages, {
          keepRecentTurns: 6,
          minTokensToCompact: 45000,
        });
        const choice = await this.callOpenRouterTurn(
          compactedMessages,
          TOOLS,
          true,
          activeRoute,
        );
        this.messages.push(choice);
        if (choice.content && String(choice.content).trim()) {
          finalText = String(choice.content).trim();
        }
        const toolCalls = Array.isArray(choice.tool_calls)
          ? choice.tool_calls
          : [];
        if (!toolCalls.length) {
          const looksLikePromise =
            writeTurns === 0 &&
            autoNudges < 2 &&
            turn > 0 &&
            /\b(i will|i'll|let me|going to|now build|will create|will write|empty workspace|workspace is empty)\b/i.test(
              finalText,
            );
          if (looksLikePromise) {
            autoNudges++;
            this.messages.push({
              role: "user",
              content:
                "Do not narrate or announce plans — invoke write_file right now to create the files directly.",
            });
            continue;
          }
          if (this.dodEnabled && writeTurns > 0) {
            this.emit("status", {
              running: true,
              progress: 94,
              text: "RUNNING DEFINITION OF DONE MATRIX (0 tokens)...",
            });
            const dodReport = await this.runDodCheck({
              touchedFiles: Array.from(filesTouched),
              previewUrl: this.devServerUrl || "",
            });
            if (!dodReport.ok) {
              if (
                dodRepairAttempts < dodReport.maxRepairAttempts &&
                turn + 1 < maxTurns
              ) {
                dodRepairAttempts++;
                this.emit("status", {
                  running: true,
                  progress: 75,
                  text: `DoD BLOCKED (${dodReport.failed} failed) · Repair ${dodRepairAttempts}/${dodReport.maxRepairAttempts}`,
                });
                this.messages.push({
                  role: "user",
                  content: formatDodFailurePrompt(
                    dodReport,
                    dodRepairAttempts,
                    dodReport.maxRepairAttempts,
                  ),
                });
                continue;
              }
              const failedList = dodReport.matrix
                .filter((m) => !m.ok)
                .map((m) => `- [Tier ${m.tier}] ${m.label}`)
                .join("\n");
              finalText = `${finalText ? `${finalText}\n\n` : ""}⚠️ Definition of Done gate still failing after ${dodRepairAttempts} repair attempt(s):\n${failedList}`;
            }
          }
          completedNaturally = true;
          break;
        }
        if (
          toolCalls.some((tc) =>
            ["write_file", "edit_file", "replace_lines"].includes(
              tc?.function?.name,
            ),
          )
        ) {
          writeTurns++;
          noWriteStreak = 0;
        } else {
          noWriteStreak++;
        }
        if (
          toolCalls.some((tc) =>
            ["set_preview", "start_server"].includes(tc?.function?.name),
          )
        ) {
          previewEmitted = true;
        }

        // Loop / Stagnation Breaker: detect identical repeated tool turns OR endless read-only loops (even when writeTurns === 0, e.g. Fix Error!)
        const turnSig = toolCalls
          .map(
            (tc) =>
              `${tc?.function?.name || ""}:${String(tc?.function?.arguments || "").slice(0, 160)}`,
          )
          .sort()
          .join("|");
        const isDuplicateTurn = Boolean(turnSig) && seenTurnSigs.has(turnSig);
        if (turnSig) seenTurnSigs.add(turnSig);
        const isStuckReadLoop =
          (writeTurns > 0 && noWriteStreak >= 4) ||
          (writeTurns === 0 && noWriteStreak >= 5);
        const isHardReadLimit = writeTurns === 0 && noWriteStreak >= 7;
        if (isDuplicateTurn || isStuckReadLoop || isHardReadLimit) {
          if (loopWarned || isHardReadLimit) {
            finalText =
              finalText ||
              (writeTurns > 0
                ? "Files written and preview loaded. Stopped automatically to prevent a redundant verification loop."
                : "Stopped automatically after repeated read/search turns without an edit to protect your token budget.");
            completedNaturally = true;
            break;
          }
          loopWarned = true;
        }

        const results = await Promise.all(
          toolCalls.map(async (tc) => {
            const fnName = tc?.function?.name || "";
            if (fnName) toolsUsed.add(fnName);
            const args = parseToolArgsResilient(tc?.function?.arguments);
            if (
              args.path &&
              ["write_file", "edit_file", "replace_lines"].includes(fnName)
            ) {
              filesTouched.add(String(args.path));
            }
            this.emit("status", {
              running: true,
              progress: Math.min(96, pct + 8),
              text: `STEP ${turn + 1}/${maxTurns} · ${fnName}`,
            });
            let result;
            try {
              result = await this.executeTool(fnName, args);
            } catch (err) {
              result = { ok: false, error: err?.message || String(err) };
            }
            this.logger?.log("info", "tool_turn", {
              turn: turn + 1,
              fnName,
              ok: result?.ok !== false,
            });
            return { id: tc.id, result };
          }),
        );
        let turnVerifyFailed = false;
        for (const item of results) {
          if (item.result && item.result.verified === false) {
            turnVerifyFailed = true;
          }
          this.messages.push({
            role: "tool",
            tool_call_id: item.id,
            content: JSON.stringify(item.result),
          });
        }
        if (turnVerifyFailed) {
          consecutiveVerifyErrors++;
          if (
            this.arkhimChoice === "auto" &&
            consecutiveVerifyErrors >= 2 &&
            activeRoute.tier !== "high"
          ) {
            activeRoute = resolveChoiceRoute({
              choice: "auto",
              backend: this.backend,
              customModel: this.model,
              customEffort: this.reasoningEffort,
              consecutiveErrors: consecutiveVerifyErrors,
            });
            this.lastRoute = activeRoute;
            this.emit("status", {
              running: true,
              progress: 70,
              text: `ARKHIM AUTO-ESCALATED → HIGH (${activeRoute.model.split("/").pop()})`,
            });
          }
        } else {
          consecutiveVerifyErrors = 0;
        }
        if (loopWarned && (isDuplicateTurn || isStuckReadLoop)) {
          this.messages.push({
            role: "user",
            content:
              writeTurns > 0
                ? "Stop repeating read/check tool calls — your files are already written. Call set_preview({ html_file: 'index.html' }) once if needed and finish with a short final reply NOW."
                : "Stop calling read_file or search_files — you already have enough context. Apply the fix RIGHT NOW using edit_file or replace_lines, then stop.",
          });
        }
        // If capture_preview snapped a live viewport frame, inject it right away as a vision turn!
        if (this.pendingVisionFrame) {
          const frame = this.pendingVisionFrame;
          this.pendingVisionFrame = null;
          this.messages.push({
            role: "user",
            content: [
              {
                type: "text",
                text: `[LIVE VIEWPORT SELF-VISION SNAPSHOT · ${frame.width}x${frame.height} · ${frame.reason}] Inspect this rendered screenshot and fix any visual clipping, alignment, contrast, or blank canvas issues.`,
              },
              {
                type: "image_url",
                image_url: { url: frame.dataUrl },
              },
            ],
          });
        }
      }
      // Compute 0-token Semantic Diff & Architecture Drift summary after edits
      if (writeTurns > 0 && this._runArchBaseline) {
        try {
          const afterSnap = analyzeWorkspace(this.workspaceRoot);
          const semDiff = computeSemanticDiff(this._runArchBaseline, afterSnap);
          this.lastSemanticDiff = { ...semDiff, ts: Date.now() };
          runRecord.semanticDiff = semDiff.summaryLines;
          this.emit("semanticDiff", this.lastSemanticDiff);
          const archContract = loadArchitectureContract(this.workspaceRoot);
          if (archContract) {
            this.lastArchDrift = {
              ...evaluateArchitectureDrift(afterSnap, archContract),
              ts: Date.now(),
            };
            this.emit("archDrift", this.lastArchDrift);
          }
        } catch {}
      }
      this._runArchBaseline = null;
      // Auto-load index.html into Live Visual Viewport if files were written and preview wasn't triggered yet
      if (
        !previewEmitted &&
        writeTurns > 0 &&
        fs.existsSync(path.join(this.workspaceRoot, "index.html"))
      ) {
        const port = this.collector?.port || 4789;
        const tok = this.collector?.token
          ? `&token=${encodeURIComponent(this.collector.token)}`
          : "";
        const autoUrl = `http://127.0.0.1:${port}/preview/index.html?v=${Date.now()}${tok}`;
        this.emit("preview", { url: autoUrl });
      }
      if (this.running && !completedNaturally) {
        const stopMsg = `Paused at step limit (${maxTurns}/${maxTurns} steps). Click Continue to keep going from where it stopped.`;
        this.emit("chat", {
          role: "assistant",
          text: stopMsg,
          canContinue: true,
          ts: Date.now(),
        });
        finalText = stopMsg;
      }
      runRecord.status = this.running ? "Succeeded" : "Stopped";
    } catch (err) {
      runRecord.status = "Failed";
      runRecord.error = err?.message || String(err);
      throw err;
    } finally {
      runRecord.durationMs = Date.now() - runStart;
      runRecord.tokens = Math.max(0, this.usage.totalTokens - startTokens);
      runRecord.costUsd = Math.max(0, this.usage.costUsd - startCost);
      runRecord.tools = Array.from(toolsUsed);
      runRecord.files = Array.from(filesTouched);
    }

    if (finalText) this.recordChatMessage("assistant", finalText);
    return { ok: true, text: finalText };
  }

  async explainSubCore(subCore) {
    if (!subCore) return { ok: false, error: "INVALID_SUBCORE" };
    const key = subCore.contentHash || subCore.id;
    if (this.explainCache.has(key)) {
      return { ok: true, summary: this.explainCache.get(key), cached: true };
    }
    if (!this.apiKey) {
      return {
        ok: true,
        summary: subCore.summary || "Set an OpenRouter key for AI summaries.",
        cached: false,
        deterministic: true,
      };
    }
    const prompt = [
      `Summarize what this software module ("${subCore.name}" in ${subCore.core}) does in ONE crisp plain-English sentence (max 24 words) for a developer navigating an architecture map.`,
      `Files: ${(subCore.files || []).map((f) => f.file).join(", ")}`,
      `Exports: ${(subCore.exports || []).join(", ") || "none"}`,
      `Routes: ${(subCore.routes || []).join(", ") || "none"}`,
      `Depends on: ${(subCore.outgoing || []).map((d) => d.name).join(", ") || "none"}`,
    ].join("\n");
    const msg = await this.callOpenRouterTurn(
      [{ role: "user", content: prompt }],
      [],
      false,
    );
    const summary = String(msg.content || subCore.summary || "").trim();
    this.explainCache.set(key, summary);
    return { ok: true, summary, cached: false };
  }

  async runSubagentLoop(role, task) {
    this.activeSubagents++;
    const runStart = Date.now();
    const toolsUsed = new Set();
    const subRecord = {
      id: `sub_${Date.now().toString(36)}`,
      agent: role,
      role: "Task Worker",
      task: String(task || "").slice(0, 140),
      status: "Running",
      startedAt: runStart,
      durationMs: 0,
      tools: [],
    };
    this.recordAgentRun(subRecord);
    const subMessages = [
      {
        role: "system",
        content: `You are ${role}, a specialist subagent orb inside Arkhim Dive. Complete your task cleanly using workspace tools and summarize in 1 sentence.`,
      },
      { role: "user", content: task },
    ];
    const subTools = TOOLS.filter((t) => t.function.name !== "spawn_subagent");
    let summary = "";
    try {
      for (let i = 0; i < 6; i++) {
        if (!this.running) break;
        const msg = await this.callOpenRouterTurn(
          compactMessagesForTurn(subMessages, {
            keepRecentTurns: 6,
            minTokensToCompact: 45000,
          }),
          subTools,
          false,
        );
        subMessages.push(msg);
        if (msg.content) summary = String(msg.content).trim();
        const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        if (!calls.length) break;
        for (const tc of calls) {
          if (tc.function?.name) toolsUsed.add(tc.function.name);
          let args = {};
          try {
            args = JSON.parse(tc.function.arguments || "{}");
          } catch {}
          let r;
          try {
            r = await this.executeTool(tc.function.name, args, role);
          } catch (err) {
            r = { ok: false, error: err.message };
          }
          subMessages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify(r),
          });
        }
      }
      subRecord.status = "Succeeded";
    } catch (err) {
      subRecord.status = "Failed";
      throw err;
    } finally {
      this.activeSubagents = Math.max(0, this.activeSubagents - 1);
      subRecord.durationMs = Date.now() - runStart;
      subRecord.tools = Array.from(toolsUsed);
    }
    return { ok: true, role, summary };
  }

  async runCliBridge(prompt, cli) {
    const bin = cli === "codex" ? "codex" : "claude";
    const args =
      cli === "codex"
        ? ["exec", prompt]
        : ["-p", prompt, "--output-format", "stream-json", "--verbose"];
    const agentName = `${cli.toUpperCase()} CLI`;
    this.collector?.ingest({
      type: "agent_spawn",
      agent: agentName,
      agentRole: "External CLI Harness",
    });
    this.emit("status", {
      running: true,
      progress: 40,
      text: `EXECUTING · ${bin.toUpperCase()}`,
    });

    return await new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd: this.workspaceRoot,
        shell: process.platform === "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.childProc = child;
      let buf = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed.type === "assistant" && parsed.message?.content) {
              for (const block of parsed.message.content) {
                if (block.type === "text" && block.text) {
                  this.emit("chat", {
                    role: "assistant",
                    text: block.text,
                    ts: Date.now(),
                  });
                } else if (block.type === "tool_use") {
                  this.collector?.ingest({
                    type: "tool_call",
                    agent: agentName,
                    tool: block.name,
                    file: block.input?.file_path || block.input?.path || "",
                    detail: JSON.stringify(block.input || {}).slice(0, 100),
                  });
                }
              }
            }
          } catch {
            this.emit("chat", {
              role: "assistant",
              text: trimmed,
              ts: Date.now(),
            });
          }
        }
      });

      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) =>
        reject(new Error(`Failed to launch ${bin}: ${err.message}`)),
      );
      child.on("close", (code) => {
        if (code === 0) resolve({ ok: true });
        else
          reject(
            new Error(
              stderr.trim().slice(0, 300) || `${bin} exited with code ${code}`,
            ),
          );
      });
    });
  }
}

function compactMessagesForTurn(
  messages,
  { keepRecentTurns = 6, minTokensToCompact = 45000 } = {},
) {
  if (!Array.isArray(messages) || messages.length <= 4) {
    return messages;
  }

  // Always strip stale base64 vision frames older than 2 assistant turns (huge payload),
  // but NEVER mutate text/tool messages while total context is below minTokensToCompact
  // — mutating early breaks Prompt Caching (causes 100% cache misses) and causes read-file ping-pong loops!
  let visionAssistantSeen = 0;
  let visionCutoff = 0;
  for (let i = messages.length - 1; i >= 1; i--) {
    if (messages[i]?.role === "assistant") {
      visionAssistantSeen++;
      if (visionAssistantSeen >= 2) {
        visionCutoff = i;
        break;
      }
    }
  }

  const estChars = JSON.stringify(messages).length;
  const estTokens = Math.ceil(estChars / 4);
  const shouldCompactText = estTokens >= minTokensToCompact;

  let assistantSeen = 0;
  let textCutoff = 0;
  if (shouldCompactText) {
    for (let i = messages.length - 1; i >= 1; i--) {
      if (messages[i]?.role === "assistant") {
        assistantSeen++;
        if (assistantSeen >= keepRecentTurns) {
          textCutoff = i;
          break;
        }
      }
    }
  }

  if (visionCutoff <= 1 && textCutoff <= 1) return messages;

  return messages.map((msg, idx) => {
    if (idx === 0 || !msg) return msg;
    // Strip old base64 vision frames older than 2 turns
    if (
      idx < visionCutoff &&
      msg.role === "user" &&
      Array.isArray(msg.content)
    ) {
      const textOnly = msg.content
        .filter((p) => p && p.type === "text")
        .map((p) => p.text)
        .join(" ")
        .slice(0, 180);
      return {
        role: "user",
        content: `[compacted vision frame] ${textOnly}`.trim(),
      };
    }
    if (!shouldCompactText || idx >= textCutoff) return msg;
    // Compact large assistant tool_calls arguments only from very old turns (> keepRecentTurns ago)
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
      const compactCalls = msg.tool_calls.map((tc) => {
        const rawArgs = tc?.function?.arguments;
        if (typeof rawArgs === "string" && rawArgs.length > 400) {
          let compactArgs = JSON.stringify({
            compacted: true,
            bytes: rawArgs.length,
          });
          try {
            const parsed = JSON.parse(rawArgs);
            const target = parsed.path || parsed.file || parsed.command || "";
            compactArgs = JSON.stringify({
              path: target,
              compacted: `${rawArgs.length} chars written`,
            });
          } catch {}
          return {
            ...tc,
            function: { ...tc.function, arguments: compactArgs },
          };
        }
        return tc;
      });
      return {
        ...msg,
        content:
          typeof msg.content === "string" && msg.content.length > 500
            ? msg.content.slice(0, 320) + "…"
            : msg.content,
        tool_calls: compactCalls,
      };
    }
    // Compact old tool outputs only when context exceeded threshold AND older than keepRecentTurns
    if (
      msg.role === "tool" &&
      typeof msg.content === "string" &&
      msg.content.length > 400
    ) {
      let summary = msg.content.slice(0, 180).replace(/\s+/g, " ");
      try {
        const parsed = JSON.parse(msg.content);
        const status = parsed.ok === false ? "ERR" : "OK";
        const file = parsed.path || parsed.file || "";
        const lines = parsed.lines ? `${parsed.lines}L` : "";
        const err = parsed.error ? ` ${String(parsed.error).slice(0, 80)}` : "";
        summary = `[older turn ${status}${file ? ` ${file}` : ""}${lines ? ` ${lines}` : ""}${err}]`;
      } catch {}
      return {
        role: "tool",
        tool_call_id: msg.tool_call_id,
        content: summary,
      };
    }
    return msg;
  });
}

module.exports = {
  AgentHarness,
  compactMessagesForTurn,
  TOOLS,
  DEFAULT_MODEL,
  searchWorkspaceText,
  parseToolArgsResilient,
};
