// Launch Arkhim Dive Spatial Mission Control (Hardened + Encrypted API Key Persistence).
// Usage: npm run mission-control [-- <workspacePath>] [--demo]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");
const { MissionStore } = require("../app/mission-control/store");
const { RuntimeLogger } = require("../app/mission-control/logger");
const { UpdateManager } = require("../app/mission-control/updater");
const { analyzeWorkspace } = require("../app/mission-control/analyzer");
const {
  gitStatus,
  gitInit,
  gitSetRemote,
  gitDisconnectRemote,
  gitSetIdentity,
  gitCommit,
  gitPush,
  gitBranches,
  gitCheckout,
  gitPull,
  gitLog,
  gitFileDiff,
} = require("../app/mission-control/git");
const { TerminalManager } = require("../app/mission-control/terminal");
const {
  listWorkspaceFiles,
  globalSearchReplace,
} = require("../app/mission-control/workbench-ops");

if (process.platform === "win32") {
  app.setAppUserModelId("app.arkhim.harness");
}

app.whenReady().then(async () => {
  const isE2eSmoke =
    process.argv.includes("--e2e-smoke") ||
    process.env.ARKHIM_E2E_SMOKE === "1";
  const isCaptureShots = process.argv.includes("--capture-shots");
  const isRecordDemo = process.argv.includes("--record-demo");
  const rawArgs = process.argv.slice(app.isPackaged ? 1 : 2);
  const args = rawArgs.filter((a) => !a.startsWith("-"));

  const store =
    isE2eSmoke || isCaptureShots || isRecordDemo
      ? new MissionStore({
          dir: path.join(
            os.tmpdir(),
            isCaptureShots ? "arkhim-shots-store" : "arkhim-e2e-store",
          ),
          safeStorageOverride: null,
        })
      : new MissionStore();

  const isHarnessOwnRepo = (dir) =>
    Boolean(dir) &&
    fs.existsSync(path.join(dir, "app", "mission-control", "index.html"));

  if (!isE2eSmoke && Array.isArray(store.data?.recentProjects)) {
    const cleaned = store.data.recentProjects.filter(
      (p) => p?.path && !isHarnessOwnRepo(p.path),
    );
    if (cleaned.length !== store.data.recentProjects.length) {
      store.data.recentProjects = cleaned;
      store.save();
    }
  }

  const findMostRecentProjectDir = () => {
    const savedRecents = store.getPreferences().recentProjects || [];
    const nonSelf = savedRecents.find(
      (p) => p?.path && fs.existsSync(p.path) && !isHarnessOwnRepo(p.path),
    );
    if (nonSelf?.path) return path.resolve(nonSelf.path);

    // Fallback: pick most recently updated folder in projectsBaseDir
    const baseDir =
      store.getPreferences().projectsBaseDir ||
      path.join(os.homedir(), "ArkhimProjects");
    try {
      if (fs.existsSync(baseDir)) {
        const dirs = fs
          .readdirSync(baseDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => {
            const full = path.join(baseDir, d.name);
            return { full, mtimeMs: fs.statSync(full).mtimeMs };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        if (dirs[0]?.full) return dirs[0].full;
      }
    } catch {}

    const anyValid = savedRecents.find((p) => p?.path && fs.existsSync(p.path));
    return anyValid?.path ? path.resolve(anyValid.path) : process.cwd();
  };

  const workspaceRoot = args[0]
    ? path.resolve(args[0])
    : findMostRecentProjectDir();

  const logger = isE2eSmoke
    ? new RuntimeLogger({ dir: path.join(os.tmpdir(), "arkhim-e2e-logs") })
    : new RuntimeLogger();
  logger.log("info", "app_start", {
    platform: process.platform,
    electron: process.versions.electron || "",
    workspace: path.basename(workspaceRoot),
  });

  process.on("uncaughtException", (err) => {
    logger.log("error", "uncaught_exception", {
      message: err?.message || String(err),
      stack: String(err?.stack || "").slice(0, 600),
    });
  });
  process.on("unhandledRejection", (reason) => {
    logger.log("error", "unhandled_rejection", {
      message: reason?.message || String(reason),
    });
  });

  if (!isE2eSmoke && !isHarnessOwnRepo(workspaceRoot)) {
    store.addRecentProject(workspaceRoot);
  }

  const collector = new MissionCollector({ workspaceRoot, port: 4789 });
  let info = await collector.start();
  let win = null;

  const capturePreviewImpl = (reason = "") =>
    new Promise((resolve) => {
      if (!win || win.isDestroyed()) {
        return resolve({ ok: false, error: "WINDOW_UNAVAILABLE" });
      }
      const reqId = `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const channel = `mission:captureReply:${reqId}`;
      const timer = setTimeout(() => {
        ipcMain.removeAllListeners(channel);
        resolve({ ok: false, error: "CAPTURE_TIMEOUT" });
      }, 4500);
      ipcMain.once(channel, (_ev, result) => {
        clearTimeout(timer);
        resolve(result || { ok: false, error: "EMPTY_CAPTURE" });
      });
      win.webContents.send("mission:captureRequest", { reqId, reason });
    });

  const harness = new AgentHarness({
    workspaceRoot,
    collector,
    store,
    capturePreviewImpl,
    logger,
  });
  const updater = new UpdateManager({ appRef: app, logger });
  const terminals = new TerminalManager(workspaceRoot);

  win = new BrowserWindow({
    width: 1520,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: !isE2eSmoke,
    backgroundColor: "#000000",
    icon: path.join(
      __dirname,
      "..",
      "assets",
      process.platform === "win32" ? "icon.ico" : "icon.png",
    ),
    title: "ARKHIM // Cognitive Architect Harness",
    webPreferences: {
      preload: path.join(
        __dirname,
        "..",
        "app",
        "mission-control",
        "preload.js",
      ),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  win.webContents.on("render-process-gone", (_ev, details) => {
    logger.log("error", "render_process_gone", {
      reason: details?.reason || "unknown",
      exitCode: details?.exitCode ?? -1,
    });
    if (!win.isDestroyed() && details?.reason !== "clean-exit") {
      setTimeout(() => {
        if (!win.isDestroyed()) {
          win.loadFile(
            path.join(__dirname, "..", "app", "mission-control", "index.html"),
          );
        }
      }, 600);
    }
  });

  const detectProjectPreviewUrl = (wsRoot, port) => {
    // Don't auto-preview the ARKHIM harness source repo itself inside itself
    if (
      fs.existsSync(path.join(wsRoot, "app", "mission-control", "index.html"))
    ) {
      return "";
    }
    for (const rel of ["index.html", "public/index.html", "dist/index.html"]) {
      const full = path.join(wsRoot, rel);
      if (fs.existsSync(full)) {
        const tok = collector?.token
          ? `&token=${encodeURIComponent(collector.token)}`
          : "";
        return `http://127.0.0.1:${port}/preview/${encodeURI(rel)}?v=${Date.now()}${tok}`;
      }
    }
    return "";
  };

  const detectProjectDevCmd = (wsRoot) => {
    if (
      fs.existsSync(path.join(wsRoot, "app", "mission-control", "index.html"))
    ) {
      return "";
    }
    try {
      const pkgPath = path.join(wsRoot, "package.json");
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        if (pkg?.scripts?.dev) return "npm run dev";
        if (pkg?.scripts?.start) return "npm start";
      }
    } catch {}
    if (fs.existsSync(path.join(wsRoot, "Cargo.toml"))) return "cargo run";
    return "";
  };

  const getBuiltInDemos = () => {
    const demosDir = path.join(__dirname, "..", "demos");
    const list = [
      {
        id: "neon-saas-dashboard",
        name: "Demo 1 · SaaS Analytics Dashboard",
        desc: "Pick + 0-tok Tune + Live Chart + State Machine",
        dir: path.join(demosDir, "neon-saas-dashboard"),
      },
      {
        id: "orbital-3d-synth",
        name: "Demo 2 · Orbital 3D Particle Synth",
        desc: "60fps Canvas + GLSL/Param Tuner + File Satellites",
        dir: path.join(demosDir, "orbital-3d-synth"),
      },
    ];
    return list.filter((d) => fs.existsSync(d.dir));
  };

  const buildPayload = () => ({
    port: info.port,
    url: info.url,
    workspaceRoot: info.workspaceRoot,
    projectsBaseDir: store.getPreferences().projectsBaseDir,
    defaultPreviewUrl: detectProjectPreviewUrl(info.workspaceRoot, info.port),
    detectedDevCmd: detectProjectDevCmd(info.workspaceRoot),
    demos: getBuiltInDemos(),
    tokenPreview: info.token ? `${info.token.slice(0, 6)}…` : "",
    harness: harness.getConfig(),
    architecture: analyzeWorkspace(info.workspaceRoot),
  });

  const switchWorkspace = (dir) => {
    const resolved = path.resolve(dir);
    fs.mkdirSync(resolved, { recursive: true });
    info = collector.setWorkspace(resolved);
    harness.setWorkspace(resolved);
    terminals.setWorkspace(resolved);
    harness.diffReview?.clear();
    const payload = buildPayload();
    if (!win.isDestroyed()) win.webContents.send("mission:init", payload);
    return { ok: true, ...payload };
  };

  collector.on("event", (ev) => {
    if (!win.isDestroyed()) win.webContents.send("mission:event", ev);
  });
  harness.on("chat", (msg) => {
    if (!win.isDestroyed()) win.webContents.send("mission:chat", msg);
  });
  harness.on("status", (st) => {
    if (!win.isDestroyed()) win.webContents.send("mission:status", st);
  });
  harness.on("preview", (p) => {
    if (!win.isDestroyed()) win.webContents.send("mission:preview", p);
  });
  harness.on("usage", (u) => {
    if (!win.isDestroyed()) win.webContents.send("mission:usage", u);
  });
  harness.on("reasoning", (r) => {
    if (!win.isDestroyed()) win.webContents.send("mission:reasoning", r);
  });
  harness.on("toolStream", (t) => {
    if (!win.isDestroyed()) win.webContents.send("mission:toolStream", t);
  });
  harness.on("serverLog", (l) => {
    if (!win.isDestroyed()) win.webContents.send("mission:serverLog", l);
  });
  updater.on("status", (st) => {
    if (!win.isDestroyed()) win.webContents.send("mission:updaterStatus", st);
  });
  terminals.on("data", (d) => {
    if (!win.isDestroyed()) win.webContents.send("mission:termData", d);
  });
  terminals.on("exit", (d) => {
    if (!win.isDestroyed()) win.webContents.send("mission:termExit", d);
  });
  harness.on("diffs", (list) => {
    if (!win.isDestroyed()) win.webContents.send("mission:pendingDiffs", list);
  });

  ipcMain.handle("mission:info", () => buildPayload());
  ipcMain.handle("mission:architecture", () =>
    analyzeWorkspace(info.workspaceRoot),
  );
  ipcMain.handle("mission:behavior", () => harness.getBehaviorGraph());
  ipcMain.handle("mission:emitTrace", (_, payload) => {
    const ev = collector.ingest({
      type: "state_transition",
      ...(payload || {}),
    });
    return { ok: Boolean(ev), event: ev };
  });
  ipcMain.handle("mission:explainSubCore", (_, sc) =>
    harness.explainSubCore(sc),
  );
  ipcMain.handle("mission:diff", (_, file) => collector.getDiff(file));
  ipcMain.handle("mission:readFile", (_, file) =>
    harness.readWorkspaceFile(file),
  );
  ipcMain.handle("mission:saveFile", (_, file, content) =>
    harness.saveWorkspaceFileVerified(file, content),
  );
  ipcMain.handle("mission:diagnostics", () => harness.getDiagnostics());
  ipcMain.handle("mission:checkDocker", () => harness.checkDockerStatus());
  ipcMain.handle("mission:updaterState", () => updater.getState());
  ipcMain.handle("mission:updaterCheck", () => updater.checkForUpdates());
  ipcMain.handle("mission:updaterDownload", () => updater.downloadUpdate());
  ipcMain.handle("mission:updaterInstall", () => updater.quitAndInstall());
  ipcMain.handle("mission:gitStatus", () => gitStatus(info.workspaceRoot));
  ipcMain.handle("mission:gitInit", () => gitInit(info.workspaceRoot));
  ipcMain.handle("mission:gitSetRemote", (_, url) =>
    gitSetRemote(info.workspaceRoot, url),
  );
  ipcMain.handle("mission:gitDisconnectRemote", () =>
    gitDisconnectRemote(info.workspaceRoot),
  );
  ipcMain.handle("mission:gitSetIdentity", (_, payload) =>
    gitSetIdentity(info.workspaceRoot, payload),
  );
  ipcMain.handle("mission:resolvePick", (_, picked) => {
    const enriched = harness.enrichTargetContext(picked) || picked;
    const arch = analyzeWorkspace(info.workspaceRoot);
    let matchedCore = null;
    let matchedSubCore = null;
    const file = String(enriched?.file || "").replace(/\\/g, "/");
    if (file && arch?.cores) {
      for (const [coreKey, coreData] of Object.entries(arch.cores)) {
        for (const sc of coreData.subCores || []) {
          if (sc.files?.some((f) => f.file === file)) {
            matchedCore = coreKey;
            matchedSubCore = sc;
            break;
          }
        }
        if (matchedSubCore) break;
      }
    }
    return {
      ok: true,
      target: enriched,
      matchedCore,
      matchedSubCore,
      matchedSymbol: enriched?.matchedSymbol || null,
    };
  });
  ipcMain.handle("mission:gitCommit", (_, msg, files) =>
    gitCommit(info.workspaceRoot, msg, files),
  );
  ipcMain.handle("mission:gitPush", () => gitPush(info.workspaceRoot));
  ipcMain.handle("mission:gitBranches", () => gitBranches(info.workspaceRoot));
  ipcMain.handle("mission:gitCheckout", (_, branch, opts) =>
    gitCheckout(info.workspaceRoot, branch, opts),
  );
  ipcMain.handle("mission:gitPull", () => gitPull(info.workspaceRoot));
  ipcMain.handle("mission:gitLog", (_, limit) =>
    gitLog(info.workspaceRoot, limit),
  );
  ipcMain.handle("mission:gitFileDiff", (_, file) =>
    gitFileDiff(info.workspaceRoot, file),
  );
  ipcMain.handle("mission:termCreate", () => terminals.create());
  ipcMain.handle("mission:termWrite", (_, id, input) =>
    terminals.write(id, input),
  );
  ipcMain.handle("mission:termKill", (_, id) => terminals.kill(id));
  ipcMain.handle("mission:termList", () => terminals.list());
  ipcMain.handle("mission:workspaceFiles", () => ({
    ok: true,
    files: listWorkspaceFiles(info.workspaceRoot),
  }));
  ipcMain.handle("mission:globalSearch", (_, opts) =>
    globalSearchReplace(info.workspaceRoot, opts),
  );
  ipcMain.handle("mission:getPendingDiffs", () => ({
    ok: true,
    diffs: harness.diffReview.list(),
  }));
  ipcMain.handle("mission:acceptDiff", (_, file) => {
    const res = harness.diffReview.accept(file);
    if (!win.isDestroyed())
      win.webContents.send("mission:pendingDiffs", harness.diffReview.list());
    return res;
  });
  ipcMain.handle("mission:rejectDiff", (_, file) => {
    const res = harness.diffReview.reject(info.workspaceRoot, file);
    if (!win.isDestroyed())
      win.webContents.send("mission:pendingDiffs", harness.diffReview.list());
    return res;
  });
  ipcMain.handle("mission:acceptAllDiffs", () => {
    const res = harness.diffReview.acceptAll();
    if (!win.isDestroyed()) win.webContents.send("mission:pendingDiffs", []);
    return res;
  });
  ipcMain.handle("mission:rejectAllDiffs", () => {
    const res = harness.diffReview.rejectAll(info.workspaceRoot);
    if (!win.isDestroyed()) win.webContents.send("mission:pendingDiffs", []);
    return res;
  });
  ipcMain.handle("mission:installPackage", (_, payload) =>
    harness.installPackage(payload),
  );
  ipcMain.handle("mission:listLocalModels", (_, baseUrl) =>
    harness.listLocalModels(baseUrl),
  );
  ipcMain.handle("mission:detectLocalRuntimes", (_, baseUrl) =>
    harness.detectLocalRuntimes(baseUrl),
  );
  ipcMain.handle("mission:toggleSkill", (_, id, enabled) => {
    harness.skills.toggle(id, enabled);
    return harness.getConfig();
  });
  ipcMain.handle("mission:installSkill", (_, payload) => {
    const res = harness.skills.installCustomSkill(payload);
    return { ...res, config: harness.getConfig() };
  });
  ipcMain.handle("mission:harnessConfig", (_, cfg) =>
    cfg ? harness.configure(cfg) : harness.getConfig(),
  );
  ipcMain.handle("mission:testConnection", () => harness.testConnection());
  ipcMain.handle("mission:removeApiKey", () => harness.removeApiKey());
  ipcMain.handle("mission:dashboardState", () => harness.getDashboardState());
  ipcMain.handle(
    "mission:harnessSend",
    (_, prompt, targetContext, attachments) =>
      harness.sendPrompt(prompt, targetContext, attachments),
  );
  ipcMain.handle("mission:saveAttachment", (_, payload) => {
    if (!payload?.name || !payload?.base64) return { ok: false };
    const safeName = String(payload.name).replace(/[^a-zA-Z0-9._-]+/g, "_");
    const rel = `assets/${Date.now().toString(36)}-${safeName}`;
    const full = path.join(info.workspaceRoot, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(payload.base64, "base64"));
    return { ok: true, savedRelPath: rel };
  });
  ipcMain.handle("mission:harnessStop", () => {
    harness.stop();
    return { ok: true };
  });
  ipcMain.handle("mission:stopServer", () => {
    harness.stopDevServer();
    return { ok: true };
  });
  ipcMain.handle("mission:harnessReset", () => harness.resetConversation());
  ipcMain.handle("mission:undo", () => harness.undoLastCheckpoint());
  ipcMain.handle("mission:scanParams", () => harness.scanParams());
  ipcMain.handle("mission:applyParams", (_, updates) =>
    harness.applyTunedParams(updates),
  );
  ipcMain.handle("mission:startDevServer", (_, cmd) => {
    const targetCmd =
      String(cmd || "").trim() || detectProjectDevCmd(info.workspaceRoot);
    if (!targetCmd) {
      return { ok: false, error: "No dev script detected in project" };
    }
    return harness.startDevServer({ command: targetCmd });
  });
  ipcMain.handle("mission:chooseProjectsDir", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "Choose Folder Where New Projects Will Be Saved",
      defaultPath: store.getPreferences().projectsBaseDir,
      properties: ["openDirectory", "createDirectory"],
    });
    if (res.canceled || !res.filePaths?.[0])
      return { ok: false, canceled: true };
    const chosen = path.resolve(res.filePaths[0]);
    store.setPreferences({ projectsBaseDir: chosen });
    return { ok: true, projectsBaseDir: chosen };
  });
  ipcMain.handle("mission:newProject", (_, rawName, customBaseDir) => {
    const slug =
      String(rawName || "arkhim-project")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "") || `project-${Date.now()}`;
    const baseDir =
      customBaseDir && String(customBaseDir).trim()
        ? path.resolve(String(customBaseDir).trim())
        : store.getPreferences().projectsBaseDir ||
          path.join(os.homedir(), "ArkhimProjects");
    store.setPreferences({ projectsBaseDir: baseDir });
    return switchWorkspace(path.join(baseDir, slug));
  });
  ipcMain.handle("mission:openProjectPath", (_, dir) => {
    if (!dir || !fs.existsSync(dir)) return { ok: false, error: "NOT_FOUND" };
    return switchWorkspace(dir);
  });
  ipcMain.handle("mission:openProjectDialog", async () => {
    const res = await dialog.showOpenDialog(win, {
      title: "Select Project Workspace",
      properties: ["openDirectory", "createDirectory"],
    });
    if (res.canceled || !res.filePaths?.[0])
      return { ok: false, canceled: true };
    return switchWorkspace(res.filePaths[0]);
  });
  ipcMain.handle("mission:resolveGate", (_, payload) => {
    harness.resolveGate(payload.nodeId, payload.decision);
    collector.ingest({
      type: "tool_call",
      agent: "Human Operator",
      tool: `gate:${payload.decision}`,
      zone: "mcp",
      detail: `Operator ${payload.decision} gate for ${payload.nodeId}`,
      status: payload.decision === "allowed" ? "ok" : "warn",
    });
    return { ok: true };
  });

  const consoleErrors = [];
  if (isE2eSmoke) {
    win.webContents.on("console-message", (ev, levelArg, msgArg) => {
      const lvl =
        typeof ev?.level === "string" || typeof ev?.level === "number"
          ? ev.level
          : levelArg;
      const msg = typeof ev?.message === "string" ? ev.message : msgArg;
      if (lvl === "error" || lvl === 3) {
        consoleErrors.push(String(msg || "console.error"));
      }
    });
  }

  await win.loadFile(
    path.join(__dirname, "..", "app", "mission-control", "index.html"),
  );
  win.webContents.send("mission:init", buildPayload());

  console.log(
    `Arkhim Dive Mission Control active on ${info.url} (Bearer token protected · watching ${info.workspaceRoot})`,
  );

  if (isE2eSmoke) {
    const sampleWs = path.join(os.tmpdir(), "arkhim-e2e-preview-ws");
    fs.mkdirSync(path.join(sampleWs, "public"), { recursive: true });
    fs.writeFileSync(
      path.join(sampleWs, "public", "index.html"),
      "<!doctype html><html><body><h1>E2E Preview</h1></body></html>",
    );
    const outFile = process.env.ARKHIM_E2E_OUT || "";
    try {
      const report = await win.webContents.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const checks = {};
        checks.globalsLoaded = Boolean(
          window.mission &&
          window.arkhimUi &&
          window.CodeMirror &&
          window.IsometricNeuralMap &&
          window.BehaviorStateMap &&
          window.createInspectorController &&
          window.createDashboardController
        );
        const splash = document.getElementById("arkhim-splash");
        checks.splashVisible = Boolean(splash && !splash.classList.contains("hidden"));
        document.getElementById("btn-enter-harness")?.click();
        await wait(120);
        checks.splashDismissed = Boolean(splash && splash.classList.contains("hidden"));

        const info = await window.mission.getInfo();
        const arch = await window.mission.getArchitecture();
        const beh = await window.mission.getBehavior();
        const dash = await window.mission.getDashboardState();
        const diag = await window.mission.getDiagnostics();
        checks.ipcInfo = Boolean(info && info.workspaceRoot && info.port > 0);
        checks.ipcArch = Boolean(arch && arch.totalFiles >= 1);
        checks.ipcBehavior = Boolean(beh && Array.isArray(beh.machines));
        checks.ipcDashTools15 = Boolean(dash && dash.tools && dash.tools.length >= 17);
        checks.ipcDiagnosticsClean = Boolean(diag && diag.auditChain && diag.auditChain.intact === true);

        const views = ["runs", "memory", "ship", "tools", "settings", "harness"];
        const switched = [];
        for (const v of views) {
          const btn = document.querySelector('.nav-item[data-view="' + v + '"]');
          btn?.click();
          await wait(90);
          const pane = document.getElementById("view-" + v);
          if (pane && pane.classList.contains("active")) switched.push(v);
          if (v === "tools") {
            const badge = document.getElementById("audit-chain-badge")?.textContent || "";
            const cards = document.querySelectorAll("#tools-catalog-grid .tool-card").length;
            checks.toolsViewRendered = badge.includes("Verified") && cards >= 17;
          }
          if (v === "memory") {
            await wait(140);
            const mc = document.getElementById("memory-canvas");
            checks.memoryGraphInteractive = Boolean(mc && mc.width > 0 && mc.height > 0);
          }
          if (v === "settings") {
            document.getElementById("btn-export-diag")?.click();
            await wait(100);
            const pre = document.getElementById("diag-output");
            checks.diagnosticsUiRendered = Boolean(pre && pre.style.display === "block" && pre.textContent.includes("arkhim-harness"));
            const upd = await window.mission.updaterState();
            checks.updaterAndDockerUi = Boolean(
              upd &&
              upd.currentVersion &&
              document.getElementById("set-docker-sandbox") &&
              document.getElementById("btn-check-updates")
            );
          }
        }
        checks.allSixViewsSwitched = switched.length === 6;

        // Verify CodeMirror 5 mounts live inside Inspector Drawer Edit tab
        const pick = await window.mission.resolvePick({ id: "AgentHarness", text: "AgentHarness" });
        checks.symbolResolvePick = Boolean(pick && pick.ok && pick.matchedSymbol && pick.matchedSymbol.symbol === "AgentHarness");
        // Verify switching/resuming a project with public/index.html auto-loads Live Visual Viewport
        const openedSample = await window.mission.openProjectPath(${JSON.stringify(path.join(os.tmpdir(), "arkhim-e2e-preview-ws"))});
        await wait(160);
        const vpUrl = document.getElementById("preview-url")?.value || "";
        const wvVis = document.getElementById("live-webview")?.classList.contains("visible");
        checks.autoPreviewLoaded = Boolean(openedSample?.ok && vpUrl.includes("/preview/public/index.html") && wvVis);
        await window.mission.openProjectPath(info.workspaceRoot);
        await wait(80);
        if (pick?.matchedSubCore) {
          document.getElementById("btn-mode-arch")?.click();
          const cmHost = document.createElement("textarea");
          document.body.appendChild(cmHost);
          const cm = window.CodeMirror.fromTextArea(cmHost, { mode: "javascript", theme: "arkhim-mono", lineNumbers: true });
          cm.setValue("const ok = true;");
          checks.codeMirrorLive = Boolean(cm.getValue() === "const ok = true;" && document.querySelector(".cm-s-arkhim-mono.CodeMirror"));
          cm.toTextArea();
          cmHost.remove();
        }

        document.getElementById("btn-mode-behavior")?.click();
        await wait(90);
        checks.behaviorModeActive = Boolean(document.getElementById("behavior-stage")?.classList.contains("active"));
        document.getElementById("btn-mode-arch")?.click();
        await wait(60);

        return { checks, switched };
      })()`);
      const allChecksOk = Object.values(report.checks).every(Boolean);
      const passed = allChecksOk && consoleErrors.length === 0;
      const result = {
        ok: passed,
        electron: process.versions.electron,
        checks: report.checks,
        consoleErrors,
      };
      if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
      console.log(`ARKHIM_E2E_RESULT:${JSON.stringify(result)}`);
      await collector.stop();
      app.exit(passed ? 0 : 1);
      return;
    } catch (err) {
      const result = {
        ok: false,
        error: err?.message || String(err),
        consoleErrors,
      };
      if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
      console.log(`ARKHIM_E2E_RESULT:${JSON.stringify(result)}`);
      await collector.stop();
      app.exit(1);
      return;
    }
  }

  if (isCaptureShots) {
    const shotsDir = path.join(__dirname, "..", "docs", "screenshots");
    fs.mkdirSync(shotsDir, { recursive: true });
    win.show();
    win.focus();
    await new Promise((r) => setTimeout(r, 1400));
    const snap = async (file) => {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(shotsDir, file), img.toPNG());
    };
    await snap("01-splash.png");

    // 02: Clean Spatial Neural Map on the real ARKHIM repository (Architect preset, no demo clutter)
    await win.webContents.executeJavaScript(`(async () => {
      document.getElementById("btn-enter-harness")?.click();
      await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, ".."))});
      document.getElementById("btn-layout-arch")?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 1400));
    await snap("02-spatial-deck.png");

    // 03: Behavior Mode on neon-saas-dashboard
    await win.webContents.executeJavaScript(`(async () => {
      document.getElementById("btn-layout-build")?.click();
      await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, "..", "demos", "neon-saas-dashboard"))});
      document.getElementById("btn-map-behavior")?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    await snap("03-behavior-mode.png");

    // 05: Runs & Swarm view
    await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.nav-item[data-view="runs"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    await snap("05-runs-swarm.png");

    // 06: Memory & Skills view (3-Column Provenance Strata)
    await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.nav-item[data-view="memory"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 800));
    await snap("06-memory-skills.png");

    // 07: Ship & Packages view
    await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.nav-item[data-view="ship"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    await snap("07-ship-packages.png");

    // 04: Orbital 3D Synth + 60 FPS 0-Token Live Tuner
    await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.nav-item[data-view="harness"]')?.click();
      document.getElementById("btn-layout-build")?.click();
      await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, "..", "demos", "orbital-3d-synth"))});
    })()`);
    await new Promise((r) => setTimeout(r, 1600));
    await win.webContents.executeJavaScript(`(async () => {
      document.getElementById("btn-tune")?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    await snap("04-tuner-3d.png");

    await collector.stop();
    app.exit(0);
    return;
  }

  if (isRecordDemo) {
    const { spawn } = require("node:child_process");
    const outVideo = path.join(
      __dirname,
      "..",
      "website",
      "arkhim-live-demo-hd.mp4",
    );
    win.setBounds({ x: 80, y: 60, width: 1600, height: 900 });
    win.show();
    win.focus();
    win.setAlwaysOnTop(true);
    await new Promise((r) => setTimeout(r, 900));

    const b = win.getBounds();
    const w = b.width - (b.width % 2);
    const h = b.height - (b.height % 2);
    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "gdigrab",
        "-framerate",
        "60",
        "-offset_x",
        String(b.x),
        "-offset_y",
        String(b.y),
        "-video_size",
        `${w}x${h}`,
        "-i",
        "desktop",
        "-vf",
        "scale=1920:1080:flags=lanczos,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "17",
        "-movflags",
        "+faststart",
        outVideo,
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    );

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      // 1. Live WebGL Splash (2.2s)
      await wait(2200);

      // 2. Enter Harness -> Spatial Neural Map on real Arkhim repo
      await win.webContents.executeJavaScript(`(async () => {
        document.getElementById("btn-enter-harness")?.click();
        await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, ".."))});
        document.getElementById("btn-layout-arch")?.click();
      })()`);
      await wait(3800);

      // 3. Orbital 3D Synth + Live 60 FPS 0-Token Tuner (animate sliders!)
      await win.webContents.executeJavaScript(`(async () => {
        document.getElementById("btn-layout-build")?.click();
        await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, "..", "demos", "orbital-3d-synth"))});
      })()`);
      await wait(1600);
      await win.webContents.executeJavaScript(`(async () => {
        document.getElementById("btn-tune")?.click();
        await new Promise((r) => setTimeout(r, 500));
        const sliders = Array.from(document.querySelectorAll('input[type="range"]')).slice(0, 3);
        for (const s of sliders) {
          const min = Number(s.min || 0);
          const max = Number(s.max || 100);
          const mid = (min + max) / 2;
          for (let step = 0; step <= 18; step++) {
            const val = min + (max - min) * (0.2 + 0.6 * Math.sin((step / 18) * Math.PI));
            s.value = String(val);
            s.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise((r) => setTimeout(r, 45));
          }
          s.value = String(mid);
          s.dispatchEvent(new Event("change", { bubbles: true }));
        }
      })()`);
      await wait(900);

      // 4. Behavior Mode on neon-saas-dashboard
      await win.webContents.executeJavaScript(`(async () => {
        await window.mission.openProjectPath(${JSON.stringify(path.join(__dirname, "..", "demos", "neon-saas-dashboard"))});
        document.getElementById("btn-map-behavior")?.click();
      })()`);
      await wait(2800);

      // 5. Runs & Swarm -> Memory -> Ship & Git
      await win.webContents.executeJavaScript(
        `document.querySelector('.nav-item[data-view="runs"]')?.click()`,
      );
      await wait(2200);
      await win.webContents.executeJavaScript(
        `document.querySelector('.nav-item[data-view="memory"]')?.click()`,
      );
      await wait(2000);
      await win.webContents.executeJavaScript(
        `document.querySelector('.nav-item[data-view="ship"]')?.click()`,
      );
      await wait(2200);
    } finally {
      win.setAlwaysOnTop(false);
      await new Promise((resolve) => {
        ff.once("close", resolve);
        try {
          ff.stdin.write("q\n");
          ff.stdin.end();
        } catch {
          ff.kill("SIGINT");
        }
        setTimeout(resolve, 4000);
      });
      await collector.stop();
      app.exit(0);
    }
    return;
  }

  win.on("closed", async () => {
    logger.log("info", "app_close", {});
    harness.stop();
    harness.stopDevServer();
    terminals.closeAll();
    await collector.stop();
    app.quit();
  });
});
