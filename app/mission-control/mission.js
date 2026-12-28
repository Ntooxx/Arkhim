// Arkhim Dive — Flagship Mission Control Controller
// Connects the 3D Isometric Spatial Neural Map, Live Visual Viewport with full-screen
// crosshair Pick Element targeting, streaming OpenRouter/CLI harness, encrypted key
// persistence, device frame switcher, and slide-over diff/policy drawer.
(() => {
  const MONO = "Consolas, 'Cascadia Mono', monospace";

  const spatialCanvas = document.getElementById("spatial-canvas");
  const behaviorStage = document.getElementById("behavior-stage");
  const behaviorCanvas = document.getElementById("behavior-canvas");
  const behaviorMachinesBar = document.getElementById("behavior-machines-bar");
  const behaviorTraceTicker = document.getElementById("behavior-trace-ticker");
  const behaviorTraceCount = document.getElementById("behavior-trace-count");
  const btnModeArch = document.getElementById("btn-mode-arch");
  const btnModeBehavior = document.getElementById("btn-mode-behavior");
  const sbCanvas = document.getElementById("sandbox-canvas");
  const sbCtx = sbCanvas.getContext("2d");
  const webview = document.getElementById("live-webview");
  const viewportBody = document.getElementById("viewport-body");
  const viewportFrame = document.getElementById("viewport-frame");
  const buildOverlay = document.getElementById("build-overlay");
  const buildOverlayText = document.getElementById("build-overlay-text");
  const buildOverlayMeta = document.getElementById("build-overlay-meta");
  const buildCodeTail = document.getElementById("build-code-tail");
  const btnStopSteer = document.getElementById("btn-stop-steer");
  const commandDock = document.getElementById("command-dock");
  const btnExpandChat = document.getElementById("btn-expand-chat");
  const btnSwarmMode = document.getElementById("btn-swarm-mode");
  const btnWidenDrawer = document.getElementById("btn-widen-drawer");
  const btnServerLogs = document.getElementById("btn-server-logs");
  const serverLogsPanel = document.getElementById("server-logs-panel");
  const serverLogsBody = document.getElementById("server-logs-body");
  const btnFixServerErr = document.getElementById("btn-fix-server-err");
  const fixErrorBtn = document.getElementById("btn-fix-error");
  const urlInput = document.getElementById("preview-url");
  const mainDeck = document.getElementById("main-deck");
  const btnFullscreenVp = document.getElementById("btn-fullscreen-vp");
  const vpFullLabel = document.getElementById("vp-full-label");

  const projectNameEl = document.getElementById("project-name");
  const telTok = document.getElementById("tel-tok");
  const telCost = document.getElementById("tel-cost");
  const telLat = document.getElementById("tel-lat");
  const connText = document.getElementById("conn-text");
  const topModelSub = document.getElementById("top-model-sub");
  const opDot = document.getElementById("op-dot");
  const mapCounter = document.getElementById("map-counter");
  const mapBreadcrumb = document.getElementById("map-breadcrumb");
  const btnSurfaceRoot = document.getElementById("btn-surface-root");

  const splashEl = document.getElementById("arkhim-splash");
  const splashRecents = document.getElementById("splash-recents");
  const sidebarEl = document.getElementById("arkhim-sidebar");
  const mapJumpSearch = document.getElementById("map-jump-search");
  const toastEl = document.getElementById("arkhim-toast");
  let toastTimer = null;

  function showToast(msg, isError = false) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.toggle("error", Boolean(isError));
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  const btnDiveMode = document.getElementById("btn-dive-mode");
  const btnRewind = document.getElementById("btn-rewind");
  const rewindLabel = document.getElementById("rewind-label");
  const btnPick = document.getElementById("btn-pick");
  const btnTune = document.getElementById("btn-tune");
  const btnVisualCheck = document.getElementById("btn-visual-check");
  const tuneBtnLabel = document.getElementById("tune-btn-label");
  const tunerHud = document.getElementById("tuner-hud");
  const tunerList = document.getElementById("tuner-list");
  const btnAutoReload = document.getElementById("btn-autoreload");
  const attachRow = document.getElementById("attach-row");
  const mediaFileInput = document.getElementById("media-file-input");
  const promptShell = document.getElementById("prompt-shell");

  const projectsPop = document.getElementById("projects-popover");
  const recentList = document.getElementById("recent-list");
  const newProjInput = document.getElementById("new-proj-name");
  const newProjBaseInput = document.getElementById("new-proj-base");
  const newProjPreviewPath = document.getElementById("new-proj-preview-path");
  const btnEnterHarnessEl = document.getElementById("btn-enter-harness");

  const backendSel = document.getElementById("harness-backend");
  const modelInput = document.getElementById("harness-model");
  const keyInput = document.getElementById("openrouter-key");
  const keyStatusLabel = document.getElementById("key-status-label");
  const keyTestFeedback = document.getElementById("key-test-feedback");
  const setMaxTurns = document.getElementById("set-max-turns");
  const valMaxTurns = document.getElementById("val-max-turns");
  const setTemperature = document.getElementById("set-temperature");
  const setMaxTokens = document.getElementById("set-max-tokens");
  const setConcurrency = document.getElementById("set-concurrency");
  const setAutoVerify = document.getElementById("set-auto-verify");
  const setMemoryEnabled = document.getElementById("set-memory-enabled");
  const setSfxEnabled = document.getElementById("set-sfx-enabled");
  const setDockerSandbox = document.getElementById("set-docker-sandbox");
  const setDockerImage = document.getElementById("set-docker-image");
  const setDockerNetNone = document.getElementById("set-docker-net-none");
  const setMaxSpend = document.getElementById("set-max-spend");
  const choicePills = document.getElementById("choice-pills");
  const effortPills = document.getElementById("effort-pills");

  const policyBanner = document.getElementById("policy-banner");
  const policyBannerWhy = document.getElementById("policy-banner-why");
  const policyBannerCmd = document.getElementById("policy-banner-cmd");
  let activeGateNodeId = null;

  const chatStream = document.getElementById("chat-stream");
  const targetPill = document.getElementById("target-pill");
  const targetPillText = document.getElementById("target-pill-text");
  const promptInput = document.getElementById("prompt-input");
  const execStatus = document.getElementById("exec-status");
  const execText = document.getElementById("exec-text");
  const btnSend = document.getElementById("btn-send");

  const drawer = document.getElementById("inspector-drawer");
  const drawerTitle = document.getElementById("drawer-title");
  const drawerSub = document.getElementById("drawer-sub");
  const drawerBody = document.getElementById("drawer-body");

  const state = {
    liveUrl: "",
    autoReload: true,
    picking: false,
    running: false,
    selectedTarget: null,
    attachments: [],
    lastRuntimeError: null,
    syncTimer: null,
    streamBubbles: new Map(),
    reasoningCards: new Map(),
    sandboxStage: 0,
    sandboxPulse: 0,
    sandboxTuning: {
      glow: 18,
      orbitSpeed: 1.0,
      accent: "#ffffff",
      showCrosshair: true,
    },
    tunerParams: [],
    tunerDirty: new Map(), // key -> { key, value, file }
    lastServerStderr: "",
    chatRestoredFor: "",
    activeWorkspaceRoot: "",
    projectsBaseDir: "",
  };

  // --- 3D Isometric Spatial Neural Map ---
  const map = new window.IsometricNeuralMap(spatialCanvas, {
    onSelectNode: (node) => openInspector(node),
    onDiveCore: (coreKey, subCore = null) => {
      if (coreKey && subCore) {
        mapBreadcrumb.textContent = `SPATIAL NEURAL MAP  ›  ${coreKey.toUpperCase()}  ›  ${subCore.name.toUpperCase()}`;
        btnSurfaceRoot.textContent = `← ${coreKey.toUpperCase()}`;
        btnSurfaceRoot.style.display = "inline-flex";
        window.arkhimSfx?.playForEvent("dive");
      } else if (coreKey) {
        mapBreadcrumb.textContent = `SPATIAL NEURAL MAP  ›  ${coreKey.toUpperCase()} CORE`;
        btnSurfaceRoot.textContent = "← Root";
        btnSurfaceRoot.style.display = "inline-flex";
        window.arkhimSfx?.playForEvent("dive");
      } else {
        mapBreadcrumb.textContent = "SPATIAL NEURAL MAP";
        btnSurfaceRoot.style.display = "none";
      }
      updateCounters();
    },
    onSelectSubCore: (subCore) => openSubCoreInspector(subCore),
    onSelectFileSatellite: (file, subCore) => {
      const relPath = String(file?.file || file?.path || "");
      if (!relPath) return;
      openInspector({
        id: relPath,
        label: relPath.split("/").pop() || "file",
        file: relPath,
        zone: map.focusedCore || "backend",
        subCore,
        events: [],
      });
    },
  });

  // --- Milestone P8: 60fps Interactive Behavior & State-Machine Graph ---
  let mapViewMode = "arch"; // "arch" | "behavior"
  let tracePulseTotal = 0;
  const behaviorMap = new window.BehaviorStateMap(behaviorCanvas, {
    onSelectTransition: (tr) => {
      setTargetContext(tr);
      showToast(
        `Locked transition: ${tr.fromState} → ${tr.toState} (${tr.file || tr.machine})`,
      );
    },
    onSelectState: (st) => {
      setTargetContext(st);
      showToast(`Locked state: ${st.machine} · ${st.state}`);
    },
  });

  function renderBehaviorMachinePills() {
    if (!behaviorMachinesBar) return;
    behaviorMachinesBar.innerHTML = "";
    const list = behaviorMap.machines || [];
    if (!list.length) {
      behaviorMachinesBar.innerHTML =
        '<span style="font-family:Consolas,monospace;font-size:10.5px;color:#71717a">No state machines discovered yet</span>';
      return;
    }
    const cur = behaviorMap.getCurrentMachine();
    for (const m of list) {
      const b = document.createElement("button");
      b.className = `btn sm${cur?.id === m.id ? " active" : ""}`;
      b.textContent = m.name;
      b.onclick = () => {
        behaviorMap.selectMachine(m.id);
        renderBehaviorMachinePills();
      };
      behaviorMachinesBar.appendChild(b);
    }
  }

  async function refreshBehaviorGraph() {
    const graph = await window.mission?.getBehavior?.();
    if (!graph) return;
    behaviorMap.setGraph(graph);
    renderBehaviorMachinePills();
    behaviorMap.resize();
  }

  function setMapViewMode(mode) {
    mapViewMode = mode;
    const isBeh = mode === "behavior";
    btnModeArch?.classList.toggle("active", !isBeh);
    btnModeBehavior?.classList.toggle("active", isBeh);
    spatialCanvas.style.display = isBeh ? "none" : "block";
    behaviorStage?.classList.toggle("active", isBeh);
    mapBreadcrumb.textContent = isBeh
      ? "BEHAVIOR STATE-MACHINE GRAPH"
      : map.focusedCore
        ? `SPATIAL NEURAL MAP  ›  ${map.focusedCore.toUpperCase()} CORE`
        : "SPATIAL NEURAL MAP";
    if (isBeh) {
      refreshBehaviorGraph();
      setTimeout(() => behaviorMap.resize(), 40);
    } else {
      setTimeout(() => map.resize(), 40);
    }
  }

  btnModeArch?.addEventListener("click", () => setMapViewMode("arch"));
  btnModeBehavior?.addEventListener("click", () => setMapViewMode("behavior"));
  document.getElementById("btn-scan-behavior").onclick = () => {
    refreshBehaviorGraph();
    showToast("Rescanned workspace state machines (0 tokens)");
  };

  btnSurfaceRoot.onclick = () => map.surfaceOneLevel();
  window.addEventListener("keydown", (e) => {
    if (
      e.key === "Escape" &&
      (map.focusedCore || map.focusedSubCore) &&
      !state.picking
    ) {
      map.surfaceOneLevel();
    }
  });

  function resizeAll() {
    map.resize();
    behaviorMap.resize();
    const dpr = window.devicePixelRatio || 1;
    const r = sbCanvas.parentElement.getBoundingClientRect();
    sbCanvas.width = Math.max(100, Math.round(r.width * dpr));
    sbCanvas.height = Math.max(100, Math.round(r.height * dpr));
    sbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  let resizeRaf = 0;
  function scheduleResizeAll() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      resizeAll();
    });
  }
  resizeAll();
  map.resetCamera();
  window.addEventListener("resize", scheduleResizeAll);
  const deckResizeObserver = new ResizeObserver(scheduleResizeAll);
  deckResizeObserver.observe(viewportFrame);
  if (spatialCanvas.parentElement)
    deckResizeObserver.observe(spatialCanvas.parentElement);
  if (behaviorCanvas.parentElement)
    deckResizeObserver.observe(behaviorCanvas.parentElement);

  // --- Built-in Holographic Dashboard Sandbox Preview (when no URL loaded) ---
  function drawSandboxPreview(now) {
    if (state.liveUrl) return;
    const w = sbCanvas.parentElement.clientWidth || 400;
    const h = sbCanvas.parentElement.clientHeight || 400;
    sbCtx.clearRect(0, 0, w, h);

    // Pitch-black ARKHIM void backdrop + subtle silver eclipse corona
    sbCtx.fillStyle = "#000000";
    sbCtx.fillRect(0, 0, w, h);

    const corona = sbCtx.createRadialGradient(
      w / 2,
      h * 0.46,
      10,
      w / 2,
      h * 0.48,
      Math.max(w, h) * 0.55,
    );
    corona.addColorStop(0, "rgba(255, 255, 255, 0.08)");
    corona.addColorStop(1, "rgba(0, 0, 0, 0)");
    sbCtx.fillStyle = corona;
    sbCtx.fillRect(0, 0, w, h);

    // Whisper-fine monochrome grid
    sbCtx.strokeStyle = "rgba(255, 255, 255, 0.03)";
    sbCtx.lineWidth = 1;
    for (let x = 0; x < w; x += 32) {
      sbCtx.beginPath();
      sbCtx.moveTo(x, 0);
      sbCtx.lineTo(x, h);
      sbCtx.stroke();
    }
    for (let y = 0; y < h; y += 32) {
      sbCtx.beginPath();
      sbCtx.moveTo(0, y);
      sbCtx.lineTo(w, y);
      sbCtx.stroke();
    }

    // Minimalist Obsidian Preview Stage Card
    const cardW = Math.min(w - 44, 480);
    const cardH = Math.min(h - 64, 300);
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;

    sbCtx.save();
    sbCtx.fillStyle = "rgba(9, 9, 11, 0.96)";
    sbCtx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    sbCtx.lineWidth = 1;
    sbCtx.beginPath();
    sbCtx.roundRect(cx, cy, cardW, cardH, 10);
    sbCtx.fill();
    sbCtx.stroke();

    // Subtle monochrome window dots
    [
      "rgba(255,255,255,0.22)",
      "rgba(255,255,255,0.14)",
      "rgba(255,255,255,0.14)",
    ].forEach((col, i) => {
      sbCtx.fillStyle = col;
      sbCtx.beginPath();
      sbCtx.arc(cx + 16 + i * 11, cy + 14, 3, 0, Math.PI * 2);
      sbCtx.fill();
    });

    // Monochrome telemetry bars
    const stage = state.sandboxStage;
    const stTune = state.sandboxTuning;
    const accentCol = stTune.accent || "#ffffff";
    const bx = cx + cardW - 108;
    for (let i = 0; i < 6; i++) {
      const bh =
        10 +
        (stage >= 2 ? 22 : 8) *
          (0.5 + 0.5 * Math.sin(now * 0.0025 * stTune.orbitSpeed + i));
      sbCtx.fillStyle = i % 2 === 0 ? accentCol : "rgba(255, 255, 255, 0.28)";
      sbCtx.fillRect(bx + i * 14, cy + 72 - bh, 7, bh);
    }

    // Center ARKHIM Eclipse START button
    const btnX = cx + cardW / 2 - 48;
    const btnY = cy + cardH / 2 - 20;
    const btnW = 96;
    const btnH = 40;
    const midX = btnX + btnW / 2;
    const midY = btnY + btnH / 2;

    sbCtx.fillStyle =
      stage >= 2 ? "rgba(255, 255, 255, 0.1)" : "rgba(24, 24, 27, 0.85)";
    sbCtx.strokeStyle = stage >= 2 ? accentCol : "rgba(255, 255, 255, 0.28)";
    sbCtx.lineWidth = 1.4;
    sbCtx.shadowColor = accentCol;
    sbCtx.shadowBlur = stage >= 2 ? stTune.glow : 0;
    sbCtx.beginPath();
    sbCtx.roundRect(btnX, btnY, btnW, btnH, 8);
    sbCtx.fill();
    sbCtx.stroke();
    sbCtx.shadowBlur = 0;

    sbCtx.font = `600 11.5px ${MONO}`;
    sbCtx.fillStyle = "#ffffff";
    sbCtx.textAlign = "center";
    sbCtx.textBaseline = "middle";
    sbCtx.fillText("S T A R T", midX, midY);

    if (stage >= 1 && stTune.showCrosshair) {
      sbCtx.strokeStyle = "rgba(255, 255, 255, 0.3)";
      sbCtx.lineWidth = 1;
      sbCtx.beginPath();
      sbCtx.moveTo(midX, 0);
      sbCtx.lineTo(midX, h);
      sbCtx.moveTo(0, midY);
      sbCtx.lineTo(w, midY);
      sbCtx.stroke();

      sbCtx.save();
      sbCtx.translate(midX, midY);
      sbCtx.rotate(now * 0.001 * stTune.orbitSpeed);
      sbCtx.strokeStyle = accentCol;
      sbCtx.lineWidth = 1.4;
      sbCtx.setLineDash([12, 8]);
      sbCtx.beginPath();
      sbCtx.arc(0, 0, 52, 0, Math.PI * 2);
      sbCtx.stroke();
      sbCtx.restore();

      sbCtx.font = `600 10.5px ${MONO}`;
      const tag = "button#start-btn";
      const tw = sbCtx.measureText(tag).width + 16;
      sbCtx.fillStyle = "rgba(6, 6, 8, 0.96)";
      sbCtx.strokeStyle = accentCol;
      sbCtx.lineWidth = 1;
      sbCtx.beginPath();
      sbCtx.roundRect(midX + 26, midY - 46, tw, 22, 6);
      sbCtx.fill();
      sbCtx.stroke();
      sbCtx.fillStyle = "#ffffff";
      sbCtx.textAlign = "left";
      sbCtx.fillText(tag, midX + 34, midY - 35);
    }

    sbCtx.font = `500 10.5px ${MONO}`;
    sbCtx.fillStyle = "#71717a";
    sbCtx.textAlign = "center";
    sbCtx.fillText(
      stage === 0
        ? "A R K H I M  ·  INTELLIGENCE THAT WORKS"
        : `LIVE VIEWPORT · STAGE ${stage}/4 · 60 FPS`,
      w / 2,
      cy + cardH + 24,
    );
    sbCtx.restore();
  }

  // --- Kinetic Hero Glyphs (WebGL2 Eclipse Landing runs self-driven via landscape.js) ---
  const glyphEngine = new window.ArkhimGlyphEngine();
  document.querySelectorAll("canvas.hero-glyph[data-glyph]").forEach((cv) => {
    glyphEngine.register(cv, cv.getAttribute("data-glyph"));
  });
  document.querySelectorAll(".hero-pause-btn").forEach((btn) => {
    btn.onclick = () => {
      const paused = glyphEngine.togglePause();
      document.querySelectorAll(".hero-pause-btn").forEach((b) => {
        b.textContent = paused ? "▶" : "||";
      });
    };
  });

  // --- 0-Token Pick / Quick-Jump → Auto-Dive to Exact Core & Sub-Core ---
  async function autoDiveToTarget(probe) {
    if (!probe || !window.mission?.resolvePick) return null;
    const res = await window.mission.resolvePick(probe);
    if (!res?.ok) return null;
    if (res.matchedCore && res.matchedSubCore) {
      setMapViewMode("arch");
      map.diveIntoCore(res.matchedCore);
      map.focusSubCore(res.matchedSubCore.id);
      openSubCoreInspector(res.matchedSubCore);
      showToast(
        `0-tok Auto-Dive → ${res.matchedCore.toUpperCase()} › ${res.matchedSubCore.name}`,
      );
    }
    return res;
  }

  mapJumpSearch?.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    const q = mapJumpSearch.value.trim();
    if (!q) return;
    const res = await autoDiveToTarget({ text: q, selector: q });
    if (res?.matchedSubCore) {
      mapJumpSearch.value = "";
    } else {
      showToast(`No matching core found for "${q}"`, true);
    }
  });

  // --- Multi-View ARKHIM Sidebar Navigation ---
  let activeView = "harness";
  const topNav = document.getElementById("topnav");
  const topNavGlider = document.getElementById("topnav-glider");

  function syncTopNavGlider() {
    if (!topNav || !topNavGlider) return;
    const activeBtn = topNav.querySelector(".topnav-item.active");
    if (!activeBtn) {
      topNavGlider.classList.remove("ready");
      return;
    }
    const navRect = topNav.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (!btnRect.width) {
      topNavGlider.classList.remove("ready");
      return;
    }
    topNavGlider.style.width = `${btnRect.width}px`;
    topNavGlider.style.transform = `translateX(${
      btnRect.left - navRect.left - 3
    }px)`;
    topNavGlider.classList.add("ready");
  }

  function switchView(viewName) {
    activeView = viewName;
    document
      .querySelectorAll(".nav-item[data-view], .topnav-item[data-view]")
      .forEach((btn) => {
        btn.classList.toggle(
          "active",
          btn.getAttribute("data-view") === viewName,
        );
      });
    syncTopNavGlider();
    document.querySelectorAll(".view-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `view-${viewName}`);
    });
    if (viewName === "harness") {
      setTimeout(resizeAll, 50);
    } else if (viewName === "ship") {
      refreshGitStatus();
      refreshDashboardView();
    } else {
      refreshDashboardView();
    }
  }

  function enterApp(viewName = "harness") {
    splashEl.classList.add("hidden");
    switchView(viewName);
    setTimeout(resizeAll, 60);
  }

  document
    .querySelectorAll(".nav-item[data-view], .topnav-item[data-view]")
    .forEach((btn) => {
      btn.onclick = () => switchView(btn.getAttribute("data-view"));
    });

  if (topNav) {
    topNav.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const items = Array.from(topNav.querySelectorAll(".topnav-item"));
      const idx = items.indexOf(document.activeElement);
      if (idx < 0) return;
      e.preventDefault();
      const next =
        items[
          (idx + (e.key === "ArrowRight" ? 1 : -1) + items.length) %
            items.length
        ];
      next.focus();
      switchView(next.getAttribute("data-view"));
    });
    window.addEventListener("resize", syncTopNavGlider);
    document.addEventListener("fullscreenchange", () =>
      setTimeout(syncTopNavGlider, 60),
    );
    requestAnimationFrame(syncTopNavGlider);
    setTimeout(syncTopNavGlider, 120);
  }
  document.getElementById("btn-toggle-sidebar").onclick = () => {
    sidebarEl.classList.toggle("collapsed");
    setTimeout(resizeAll, 220);
  };
  document.getElementById("btn-enter-harness").onclick = () =>
    enterApp("harness");
  document.getElementById("btn-enter-settings").onclick = () =>
    enterApp("settings");
  document.getElementById("btn-open-splash").onclick = () => {
    splashEl.classList.remove("hidden");
  };
  document.getElementById("btn-runs-to-harness").onclick = () => {
    switchView("harness");
    promptInput.focus();
  };
  document.querySelectorAll(".starter-card[data-starter]").forEach((btn) => {
    btn.onclick = () => {
      const prompt = btn.getAttribute("data-starter");
      switchView("harness");
      promptInput.value = prompt;
      submitPrompt();
    };
  });

  function tick(now) {
    if (splashEl.classList.contains("hidden")) {
      if (activeView === "harness") {
        if (mapViewMode === "behavior") behaviorMap.render(now);
        else map.render(now);
        drawSandboxPreview(now);
      } else {
        glyphEngine.renderAll(now);
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  function flashSync(text = "SYNCING LIVE BUILD...", persist = false) {
    viewportFrame.classList.add("syncing");
    buildOverlayText.textContent = text;
    buildOverlayMeta.textContent = state.running ? "AGENT ACTIVE" : "LIVE";
    buildOverlay.classList.add("show");
    clearTimeout(state.syncTimer);
    if (!persist) {
      state.syncTimer = setTimeout(() => {
        viewportFrame.classList.remove("syncing");
        if (!state.running) buildOverlay.classList.remove("show");
      }, 1600);
    }
  }

  function updateCounters() {
    if (map.focusedCore && map.architecture?.cores?.[map.focusedCore]) {
      const c = map.architecture.cores[map.focusedCore];
      mapCounter.textContent = `${c.subCores.length} SUB-CORES · ${c.fileCount} FILES · ${c.loc} LOC`;
      return;
    }
    const totalFiles = map.architecture?.totalFiles || 0;
    const ms = map.architecture?.analyzeMs ?? 0;
    mapCounter.textContent = `${totalFiles} FILES (${ms}ms 0-TOK) · ${map.nodes.size} LIVE`;
  }

  // --- Event Handling ---
  function onMissionEvent(ev) {
    if (ev?.type === "state_transition") {
      behaviorMap.ingestTransition(ev);
      renderBehaviorMachinePills();
      tracePulseTotal++;
      if (behaviorTraceTicker) {
        behaviorTraceTicker.textContent = `LIVE TRACE · ${ev.machine}: ${ev.fromState} → ${ev.toState}${ev.trigger ? ` (${ev.trigger})` : ""}`;
      }
      if (behaviorTraceCount) {
        behaviorTraceCount.textContent = `${tracePulseTotal} pulse${tracePulseTotal === 1 ? "" : "s"}`;
      }
      return;
    }
    map.ingestEvent(ev);
    window.arkhimSfx?.playForEvent(ev.type);
    updateCounters();

    if (ev.type === "policy_block") {
      showPolicyGateBanner(ev.targetId, ev.label, ev.detail);
    }
    if (ev.previewStage != null && ev.previewStage > state.sandboxStage) {
      state.sandboxStage = ev.previewStage;
      flashSync(`STAGE ${ev.previewStage}/4 · ${ev.label}`);
    } else if (ev.type === "file_edit") {
      if (ev.skipReload) {
        flashSync(
          `SYNTAX GATE CAUGHT ERROR · AUTO-REPAIRING ${ev.label}`,
          true,
        );
      } else {
        flashSync(`HOT SYNC · ${ev.label}`);
      }
      // Refresh 0-token static architecture graph quietly after edits
      window.mission?.getArchitecture().then((arch) => {
        if (arch) {
          map.setArchitecture(arch);
          updateCounters();
        }
      });
      if (state.liveUrl && state.autoReload && !ev.skipReload) {
        try {
          webview.reload();
        } catch {}
      }
    }
    if (map.selectedNodeId === ev.targetId) {
      const node = map.nodes.get(ev.targetId);
      if (node) openInspector(node);
    }
  }

  // --- Full-Viewport Holographic Crosshair Picker inside <webview> ---
  const PICKER_INJECT_JS = `(() => {
    if (window.__arkhimPickerCleanup) window.__arkhimPickerCleanup();
    const mk = (styles) => {
      const d = document.createElement("div");
      Object.assign(d.style, { position: "fixed", pointerEvents: "none", zIndex: "2147483647", ...styles });
      document.documentElement.appendChild(d);
      return d;
    };
    const hLine = mk({ left: 0, right: 0, height: "1px", background: "rgba(255,255,255,0.45)", display: "none" });
    const vLine = mk({ top: 0, bottom: 0, width: "1px", background: "rgba(255,255,255,0.45)", display: "none" });
    const ring = mk({ border: "1.5px solid #ffffff", borderRadius: "50%", boxShadow: "0 0 18px rgba(255,255,255,0.5)", display: "none" });
    const box = mk({ border: "1.5px solid #ffffff", background: "rgba(255,255,255,0.1)", borderRadius: "4px", display: "none" });
    const tag = mk({ background: "#070709", color: "#ffffff", border: "1px solid rgba(255,255,255,0.45)", padding: "3px 9px", borderRadius: "6px", font: "600 11px Consolas, monospace", display: "none" });

    function cssSelector(el) {
      if (!el || el === document.body) return "body";
      if (el.id) return el.tagName.toLowerCase() + "#" + el.id;
      const cls = Array.from(el.classList || []).slice(0, 2).join(".");
      return el.tagName.toLowerCase() + (cls ? "." + cls : "");
    }
    function cleanup() {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      [hLine, vLine, ring, box, tag].forEach((n) => n.remove());
      window.__arkhimPickerCleanup = null;
    }
    function onMove(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const rad = Math.max(36, Math.min(72, Math.max(r.width, r.height) * 0.6));
      hLine.style.display = "block"; hLine.style.top = cy + "px";
      vLine.style.display = "block"; vLine.style.left = cx + "px";
      ring.style.display = "block";
      ring.style.left = (cx - rad) + "px"; ring.style.top = (cy - rad) + "px";
      ring.style.width = (rad * 2) + "px"; ring.style.height = (rad * 2) + "px";
      box.style.display = "block";
      box.style.left = r.left + "px"; box.style.top = r.top + "px";
      box.style.width = r.width + "px"; box.style.height = r.height + "px";
      tag.style.display = "block";
      tag.textContent = cssSelector(el);
      tag.style.left = Math.min(innerWidth - 160, cx + 18) + "px";
      tag.style.top = Math.max(8, cy - 34) + "px";
    }
    function onClick(e) {
      e.preventDefault(); e.stopPropagation();
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el) return cleanup();
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const isCanvas = el.tagName.toLowerCase() === "canvas";
      let canvasMeta = null;
      if (isCanvas && r.width > 0 && r.height > 0) {
        const localX = Math.max(0, Math.round(e.clientX - r.left));
        const localY = Math.max(0, Math.round(e.clientY - r.top));
        const xPct = Math.round((localX / r.width) * 100);
        const yPct = Math.round((localY / r.height) * 100);
        let cropDataUrl = null;
        try {
          const sx = (localX / r.width) * el.width;
          const sy = (localY / r.height) * el.height;
          const size = 220;
          const off = document.createElement("canvas");
          off.width = size;
          off.height = size;
          const octx = off.getContext("2d");
          octx.fillStyle = "#040710";
          octx.fillRect(0, 0, size, size);
          octx.drawImage(el, sx - size / 2, sy - size / 2, size, size, 0, 0, size, size);
          octx.strokeStyle = "#ffffff";
          octx.lineWidth = 2;
          octx.beginPath();
          octx.arc(size / 2, size / 2, 16, 0, Math.PI * 2);
          octx.stroke();
          cropDataUrl = off.toDataURL("image/png");
        } catch {}
        canvasMeta = { x: localX, y: localY, xPct, yPct, width: Math.round(r.width), height: Math.round(r.height), cropDataUrl };
      }
      const payload = {
        kind: isCanvas ? "canvas" : "dom",
        tag: el.tagName.toLowerCase(),
        id: el.id || "",
        selector: cssSelector(el),
        text: (el.innerText || "").trim().slice(0, 80),
        styles: { color: cs.color, backgroundColor: cs.backgroundColor, fontSize: cs.fontSize, borderRadius: cs.borderRadius },
        outerHTML: (el.outerHTML || "").slice(0, 800),
        url: location.href,
        ...(canvasMeta || {})
      };
      console.log("__ARKHIM_PICK__" + JSON.stringify(payload));
      cleanup();
    }
    function onKey(e) { if (e.key === "Escape") { console.log("__ARKHIM_PICK_CANCEL__"); cleanup(); } }
    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    window.__arkhimPickerCleanup = cleanup;
  })();`;

  function setTargetContext(ctxObj) {
    state.selectedTarget = ctxObj;
    if (!ctxObj) {
      targetPill.classList.remove("open");
      return;
    }
    if (ctxObj.kind === "subcore") {
      targetPillText.textContent = `SCOPE: ${ctxObj.core.toUpperCase()} › ${ctxObj.subCoreName} (${ctxObj.files.length} files)`;
    } else if (ctxObj.kind === "transition") {
      targetPillText.textContent = `TRANSITION: ${ctxObj.machine} · ${ctxObj.fromState} → ${ctxObj.toState}${ctxObj.file ? ` (${ctxObj.file}:${ctxObj.line || 1})` : ""}`;
    } else if (ctxObj.kind === "state") {
      targetPillText.textContent = `STATE: ${ctxObj.machine} · ${ctxObj.state}${ctxObj.file ? ` (${ctxObj.file}:${ctxObj.line || 1})` : ""}`;
    } else if (ctxObj.kind === "canvas") {
      targetPillText.textContent = `CANVAS PICK: ${ctxObj.selector} @ (${ctxObj.xPct}%, ${ctxObj.yPct}%)${ctxObj.file ? ` · ${ctxObj.file}` : ""}`;
    } else {
      targetPillText.textContent = `TARGET: ${ctxObj.selector || ctxObj.tag}${ctxObj.file ? ` · ${ctxObj.file}` : ""}`;
    }
    targetPill.classList.add("open");
    promptInput.focus();
  }

  document.getElementById("btn-clear-target").onclick = () =>
    setTargetContext(null);

  btnPick.onclick = () => {
    if (!state.liveUrl) {
      state.sandboxStage = Math.max(1, state.sandboxStage);
      setTargetContext({
        tag: "button",
        id: "start-btn",
        selector: "button#start-btn",
        text: "START",
      });
      flashSync("LOCKED DEMO TARGET · LOAD LIVE URL FOR REAL PICK");
      return;
    }
    state.picking = !state.picking;
    btnPick.classList.toggle("allow", state.picking);
    if (state.picking) {
      flashSync("CLICK ANY ELEMENT IN VIEWPORT (ESC TO CANCEL)");
      try {
        webview.executeJavaScript(PICKER_INJECT_JS);
      } catch {}
    } else {
      try {
        webview.executeJavaScript(
          "window.__arkhimPickerCleanup && window.__arkhimPickerCleanup()",
        );
      } catch {}
    }
  };

  const TRACE_BRIDGE_INJECT_JS = `(() => {
    if (window.__arkhimTraceInstalled) return;
    window.__arkhimTraceInstalled = true;
    const lastState = new Map();
    const lastAt = new Map();
    window.arkhimTrace = (machine, fromState, toState, trigger = "") => {
      const m = String(machine || "AppFSM").slice(0, 48);
      const to = String(toState || "").slice(0, 48);
      if (!to) return;
      const from = fromState != null && String(fromState).trim() ? String(fromState).slice(0, 48) : (lastState.get(m) || "Init");
      if (from === to) return;
      const now = performance.now();
      if (now - (lastAt.get(m) || -1e9) < 60) { lastState.set(m, to); return; }
      lastState.set(m, to);
      lastAt.set(m, now);
      console.log("__ARKHIM_TRACE__" + JSON.stringify({ machine: m, fromState: from, toState: to, trigger: String(trigger || "").slice(0, 48) }));
    };
  })();`;

  const isTrustedLoopbackUrl = (rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ""));
      return (
        (u.protocol === "http:" || u.protocol === "https:") &&
        (u.hostname === "127.0.0.1" || u.hostname === "localhost")
      );
    } catch {
      return false;
    }
  };

  webview.addEventListener("console-message", (e) => {
    const msg = String(e.message || "");
    const activeUrl =
      (typeof webview.getURL === "function" ? webview.getURL() : "") ||
      state.liveUrl;
    if (msg.startsWith("__ARKHIM_TRACE__")) {
      if (!isTrustedLoopbackUrl(activeUrl)) return;
      try {
        const trace = JSON.parse(msg.slice("__ARKHIM_TRACE__".length));
        window.mission?.emitTrace?.(trace);
      } catch {}
      return;
    }
    if (msg.startsWith("__ARKHIM_PICK__")) {
      if (!isTrustedLoopbackUrl(activeUrl)) return;
      state.picking = false;
      btnPick.classList.remove("allow");
      try {
        const picked = JSON.parse(msg.slice("__ARKHIM_PICK__".length));
        const m = String(picked.url || "").match(/\/preview\/([^?#]+)/);
        if (m) picked.file = decodeURIComponent(m[1]);
        if (picked.kind === "canvas" && picked.cropDataUrl) {
          state.attachments.push({
            name: `canvas-crop-${picked.xPct}x${picked.yPct}.png`,
            kind: "image",
            dataUrl: picked.cropDataUrl,
          });
          delete picked.cropDataUrl;
          renderAttachments();
        }
        setTargetContext(picked);
        autoDiveToTarget(picked);
        flashSync(
          picked.kind === "canvas"
            ? `CANVAS LOCKED @ (${picked.xPct}%, ${picked.yPct}%) + CROP ATTACHED`
            : `LOCKED: ${picked.selector} · 0-TOK AUTO-DIVE`,
        );
      } catch {}
      return;
    }
    if (msg === "__ARKHIM_PICK_CANCEL__") {
      state.picking = false;
      btnPick.classList.remove("allow");
      return;
    }
    if (e.level >= 2 && msg) {
      const isNoise =
        /Electron Security Warning|Content-Security-Policy|Autofill\.|Deprecation|DevTools|Third-party cookie|__ARKHIM_/i.test(
          msg,
        ) || /^(?:chrome|devtools|electron):/i.test(String(e.sourceId || ""));
      if (isNoise) return;
      state.lastRuntimeError = {
        message: msg,
        sourceId: e.sourceId || "",
        line: e.line || 0,
      };
      fixErrorBtn.title = `L${e.line || 0}: ${msg}`;
      fixErrorBtn.classList.add("show");
    }
  });

  fixErrorBtn.onclick = () => {
    if (!state.lastRuntimeError) return;
    const err = state.lastRuntimeError;
    fixErrorBtn.classList.remove("show");
    const m = String(err.sourceId || "").match(/\/preview\/([^?#]+)/);
    const file = m ? decodeURIComponent(m[1]) : "";
    const fixPrompt = `Fix this runtime error${file ? ` in ${file} line ${err.line}` : ""}: ${err.message}`;
    window.mission?.harnessSend(fixPrompt, file ? { file } : null);
  };

  // --- Milestone P7: 60fps Live Parameter / Uniform / Physics HUD ---
  const READ_LIVE_PARAMS_JS = `(() => {
    const out = [];
    const src = window.__ARKHIM_PARAMS__ || window.CONFIG || null;
    if (src && typeof src === "object") {
      for (const [k, raw] of Object.entries(src)) {
        if (raw && typeof raw === "object" && "value" in raw) {
          out.push({
            key: k,
            label: raw.label || k,
            type: raw.type || (typeof raw.value === "boolean" ? "boolean" : (typeof raw.value === "string" && raw.value.startsWith("#")) ? "color" : "number"),
            value: raw.value,
            min: raw.min,
            max: raw.max,
            step: raw.step,
            wrapped: true
          });
        } else if (typeof raw === "number" || typeof raw === "boolean" || (typeof raw === "string" && /^#[0-9a-f]{3,8}$/i.test(raw))) {
          const type = typeof raw === "boolean" ? "boolean" : typeof raw === "string" ? "color" : "number";
          const abs = Math.abs(Number(raw) || 0);
          out.push({
            key: k,
            label: k,
            type,
            value: raw,
            min: Number(raw) < 0 ? Number(raw) * 2 : 0,
            max: abs === 0 ? 10 : abs < 1 ? 2 : Math.ceil(abs * 2.5),
            step: abs < 1 ? 0.01 : Number.isInteger(raw) && abs >= 2 ? 1 : 0.1,
            wrapped: false
          });
        }
      }
    }
    if (!out.length) {
      // Zero-setup fallback: discover :root CSS variables automatically
      const seenCss = new Set();
      for (const sheet of Array.from(document.styleSheets || [])) {
        let rules;
        try { rules = sheet.cssRules; } catch { continue; }
        for (const r of Array.from(rules || [])) {
          if (!r.style || !/:root/i.test(r.selectorText || "")) continue;
          for (let i = 0; i < r.style.length; i++) {
            const prop = r.style[i];
            if (!prop.startsWith("--") || seenCss.has(prop)) continue;
            const rawV = r.style.getPropertyValue(prop).trim();
            const numM = rawV.match(/^(-?\\d+(?:\\.\\d+)?)(px|rem|em|%)?$/);
            if (/^#[0-9a-f]{6}$/i.test(rawV)) {
              seenCss.add(prop);
              out.push({ key: prop, label: prop.replace(/^--/, ""), type: "color", value: rawV, cssVar: true });
            } else if (numM) {
              seenCss.add(prop);
              const val = Number(numM[1]);
              const unit = numM[2] || "";
              const abs = Math.abs(val);
              out.push({
                key: prop,
                label: prop.replace(/^--/, "") + (unit ? " (" + unit + ")" : ""),
                type: "number",
                value: val,
                unit,
                cssVar: true,
                min: val < 0 ? val * 2 : 0,
                max: abs === 0 ? 10 : abs < 1 ? 2 : Math.ceil(abs * 2.5),
                step: abs < 1 ? 0.01 : Number.isInteger(val) && abs >= 2 ? 1 : 0.1
              });
            }
            if (out.length >= 12) break;
          }
        }
      }
    }
    return out;
  })();`;

  function mutateLiveParam(param, nextVal) {
    param.value = nextVal;
    if (!state.liveUrl) {
      state.sandboxStage = Math.max(2, state.sandboxStage);
      state.sandboxTuning[param.key] = nextVal;
      return;
    }
    state.tunerDirty.set(param.key, {
      key: param.key,
      value: nextVal,
      file: param.file || null,
    });
    const js =
      param.cssVar || String(param.key).startsWith("--")
        ? `(() => {
          document.documentElement.style.setProperty(${JSON.stringify(param.key)}, ${JSON.stringify(String(nextVal) + (param.unit || ""))});
        })();`
        : `(() => {
          const target = window.__ARKHIM_PARAMS__ || window.CONFIG;
          if (!target) return;
          const cur = target[${JSON.stringify(param.key)}];
          if (cur && typeof cur === "object" && "value" in cur) {
            cur.value = ${JSON.stringify(nextVal)};
          } else {
            target[${JSON.stringify(param.key)}] = ${JSON.stringify(nextVal)};
          }
          window.dispatchEvent(new CustomEvent("arkhim:param", { detail: { key: ${JSON.stringify(param.key)}, value: ${JSON.stringify(nextVal)} } }));
        })();`;
    try {
      webview.executeJavaScript(js);
    } catch {}
  }

  function renderTunerHud() {
    tunerList.innerHTML = "";
    const params = state.tunerParams;
    tuneBtnLabel.textContent = params.length
      ? `Tune (${params.length})`
      : "Tune";

    if (!params.length) {
      const empty = document.createElement("div");
      empty.style.cssText =
        "font-family:Consolas,monospace;font-size:11px;color:#94a3b8;line-height:1.5;display:flex;flex-direction:column;gap:8px";
      empty.innerHTML =
        "<div>No <code>window.__ARKHIM_PARAMS__</code> or <code>CONFIG</code> detected in this page yet.</div>";
      const wireBtn = document.createElement("button");
      wireBtn.className = "btn cyan";
      wireBtn.textContent = "Auto-Wire Live Params via AI";
      wireBtn.onclick = () => {
        tunerHud.classList.remove("open");
        window.mission?.harnessSend(
          "Expose the main tunable physics, speed, visual glow, and color parameters of the current app/game on window.__ARKHIM_PARAMS__ and read from them live in the animation loop so I can tune them at 60fps.",
        );
      };
      empty.appendChild(wireBtn);
      tunerList.appendChild(empty);
      return;
    }

    for (const p of params) {
      const row = document.createElement("div");
      row.className = "tuner-row";
      const top = document.createElement("div");
      top.className = "tuner-row-top";
      const nameEl = document.createElement("span");
      nameEl.textContent = p.label || p.key;
      const valEl = document.createElement("span");
      valEl.className = "tuner-val";
      valEl.textContent = String(p.value);
      top.append(nameEl, valEl);
      row.appendChild(top);

      if (p.type === "boolean") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = Boolean(p.value);
        cb.onchange = () => {
          valEl.textContent = String(cb.checked);
          mutateLiveParam(p, cb.checked);
        };
        top.appendChild(cb);
      } else if (p.type === "color") {
        const inp = document.createElement("input");
        inp.type = "color";
        inp.className = "tuner-color";
        inp.value = String(p.value).length === 7 ? p.value : "#00f0ff";
        inp.oninput = () => {
          valEl.textContent = inp.value;
          mutateLiveParam(p, inp.value);
        };
        row.appendChild(inp);
      } else {
        const inp = document.createElement("input");
        inp.type = "range";
        inp.className = "tuner-range";
        inp.min = String(p.min ?? 0);
        inp.max = String(p.max ?? 10);
        inp.step = String(p.step ?? 0.1);
        inp.value = String(p.value ?? 0);
        inp.oninput = () => {
          const num = Number(inp.value);
          valEl.textContent = String(num);
          mutateLiveParam(p, num);
        };
        row.appendChild(inp);
      }
      tunerList.appendChild(row);
    }
  }

  async function refreshTunerParams() {
    state.tunerDirty.clear();
    if (!state.liveUrl) {
      state.tunerParams = [
        {
          key: "glow",
          label: "Neon Glow",
          type: "number",
          value: state.sandboxTuning.glow,
          min: 0,
          max: 40,
          step: 1,
        },
        {
          key: "orbitSpeed",
          label: "Orbit Speed",
          type: "number",
          value: state.sandboxTuning.orbitSpeed,
          min: 0,
          max: 5,
          step: 0.1,
        },
        {
          key: "accent",
          label: "Accent Color",
          type: "color",
          value: state.sandboxTuning.accent,
        },
        {
          key: "showCrosshair",
          label: "Crosshair HUD",
          type: "boolean",
          value: state.sandboxTuning.showCrosshair,
        },
      ];
      renderTunerHud();
      return;
    }

    let live = [];
    try {
      live = (await webview.executeJavaScript(READ_LIVE_PARAMS_JS)) || [];
    } catch {}
    const scanned = (await window.mission?.scanParams()) || [];
    const fileByKey = new Map(scanned.map((s) => [s.key, s.file]));
    const merged = live.map((p) => ({
      ...p,
      file: fileByKey.get(p.key) || null,
    }));
    // If live page has none, still surface any statically detected CONFIG / GLSL uniform params
    state.tunerParams = merged.length ? merged : scanned;
    renderTunerHud();
  }

  // --- Live Self-Vision Capture (webview.capturePage + 1-click Visual Check) ---
  async function captureViewportPng() {
    try {
      if (state.liveUrl && typeof webview.capturePage === "function") {
        const img = await webview.capturePage();
        if (img && !img.isEmpty?.()) {
          const sz = img.getSize ? img.getSize() : { width: 0, height: 0 };
          return {
            ok: true,
            dataUrl: img.toDataURL(),
            width: sz.width,
            height: sz.height,
            url: state.liveUrl,
          };
        }
      }
      if (sbCanvas) {
        return {
          ok: true,
          dataUrl: sbCanvas.toDataURL("image/png"),
          width: sbCanvas.clientWidth || sbCanvas.width,
          height: sbCanvas.clientHeight || sbCanvas.height,
          url: state.liveUrl || "sandbox://preview",
        };
      }
      return { ok: false, error: "NO_ACTIVE_VIEWPORT" };
    } catch (err) {
      return { ok: false, error: err?.message || "CAPTURE_ERROR" };
    }
  }

  btnVisualCheck?.addEventListener("click", async () => {
    if (state.running) {
      showToast("Wait for current run to finish first", true);
      return;
    }
    showToast("Capturing live viewport for AI Visual Check...");
    const cap = await captureViewportPng();
    if (!cap?.ok || !cap.dataUrl) {
      showToast(cap?.error || "Viewport capture failed", true);
      return;
    }
    const att = {
      name: `visual-check-${cap.width}x${cap.height}.png`,
      kind: "image",
      dataUrl: cap.dataUrl,
    };
    flashSync(`VISUAL CHECK · ${cap.width}x${cap.height} PNG SENT TO AGENT`);
    window.mission?.harnessSend(
      "Inspect this live screenshot of the rendered app. Check for any visual clipping, overlapping text, broken layout, poor contrast, or blank canvas issues — if everything looks clean say so briefly, otherwise fix the issues surgically.",
      state.liveUrl ? { url: state.liveUrl } : null,
      [att],
    );
  });

  btnTune.onclick = async () => {
    const open = tunerHud.classList.toggle("open");
    btnTune.classList.toggle("cyan", open);
    if (open) await refreshTunerParams();
  };
  document.getElementById("btn-close-tuner").onclick = () => {
    tunerHud.classList.remove("open");
    btnTune.classList.remove("cyan");
  };
  document.getElementById("btn-refresh-params").onclick = refreshTunerParams;
  document.getElementById("btn-apply-params").onclick = async () => {
    if (!state.liveUrl) {
      flashSync("SANDBOX TUNED LIVE (LOAD APP TO SYNC TO DISK)");
      return;
    }
    const updates = Array.from(state.tunerDirty.values());
    if (!updates.length) {
      flashSync("DRAG A SLIDER FIRST TO SYNC");
      return;
    }
    const res = await window.mission?.applyParams(updates);
    if (res?.ok) {
      state.tunerDirty.clear();
      const n =
        res.applied.filter((a) => a.changed).length || res.applied.length;
      flashSync(`SYNCED ${n} PARAM(S) TO CODE · 0 TOKENS`);
      window.arkhimSfx?.playForEvent("test_run");
    } else {
      flashSync("NO MATCHING SOURCE LITERALS FOUND");
    }
  };

  const WEBVIEW_SCROLLBAR_CSS = `
    *::-webkit-scrollbar { width: 5px !important; height: 5px !important; }
    *::-webkit-scrollbar-track { background: transparent !important; }
    *::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.18) !important; border-radius: 999px !important; }
    *::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.34) !important; }
    *::-webkit-scrollbar-corner { background: transparent !important; }
  `;

  webview.addEventListener("did-finish-load", () => {
    try {
      webview.insertCSS(WEBVIEW_SCROLLBAR_CSS);
    } catch {}
    try {
      webview.executeJavaScript(TRACE_BRIDGE_INJECT_JS);
    } catch {}
    setTimeout(refreshTunerParams, 200);
  });

  // --- Deck Layout Presets (Build | Architect | Focus) & Draggable Splitters ---
  // Top row: Spatial Map | Live Visual Viewport (side-by-side)
  // Bottom row: Full-width vertically resizable Agent Chat
  const DECK_PRESETS = {
    build: { map: 50, vp: 50, chatH: 235, full: false },
    architect: { map: 60, vp: 40, chatH: 205, full: false },
    focus: { map: 50, vp: 50, chatH: 235, full: true },
  };
  let deckCols = { map: 50, vp: 50, chatH: 235 };
  try {
    const saved = JSON.parse(
      localStorage.getItem("arkhim_deck_layout_v2") || "null",
    );
    if (saved && saved.vp >= 25 && saved.chatH >= 140) deckCols = saved;
  } catch {}

  function applyDeckCols(cols, persist = true) {
    deckCols = cols;
    mainDeck.style.setProperty("--deck-map", `${Math.max(20, cols.map)}fr`);
    mainDeck.style.setProperty("--deck-vp", `${Math.max(20, cols.vp)}fr`);
    mainDeck.style.setProperty(
      "--deck-chat-h",
      `${Math.max(140, Math.min(540, Math.round(cols.chatH || 235)))}px`,
    );
    if (persist) {
      try {
        localStorage.setItem("arkhim_deck_layout_v2", JSON.stringify(cols));
      } catch {}
    }
    setTimeout(resizeAll, 40);
  }

  function applyDeckPreset(name) {
    const p = DECK_PRESETS[name];
    if (!p) return;
    mainDeck.classList.remove("chat-wide");
    mainDeck.classList.toggle("viewport-full", p.full);
    vpFullLabel.textContent = p.full ? "Split View" : "Fullscreen";
    applyDeckCols({ map: p.map, vp: p.vp, chatH: p.chatH }, !p.full);
    document.querySelectorAll("[data-deck-preset]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        btn.getAttribute("data-deck-preset") === name,
      );
    });
  }

  document.querySelectorAll("[data-deck-preset]").forEach((btn) => {
    btn.addEventListener("click", () =>
      applyDeckPreset(btn.getAttribute("data-deck-preset")),
    );
  });
  applyDeckCols(deckCols, false);

  function bindSplitter(el, which) {
    if (!el) return;
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const deckW = Math.max(600, mainDeck.clientWidth);
      const deckH = Math.max(400, mainDeck.clientHeight);
      const start = { ...deckCols };
      const isFull = mainDeck.classList.contains("viewport-full");
      el.classList.add("active");
      mainDeck.classList.add(which === "vp-chat" ? "dragging-row" : "dragging");
      mainDeck.classList.remove("chat-wide");

      const onMove = (ev) => {
        if (which === "map-vp" && !isFull) {
          const dxPct = ((ev.clientX - startX) / deckW) * 100;
          const nextMap = Math.max(22, Math.min(78, start.map + dxPct));
          applyDeckCols(
            {
              map: Math.round(nextMap),
              vp: Math.round(100 - nextMap),
              chatH: start.chatH,
            },
            false,
          );
        } else if (which === "vp-chat") {
          const dy = startY - ev.clientY; // dragging up makes bottom chat taller
          const nextH = Math.max(140, Math.min(deckH - 260, start.chatH + dy));
          applyDeckCols(
            { map: start.map, vp: start.vp, chatH: Math.round(nextH) },
            false,
          );
        }
      };
      const onUp = () => {
        el.classList.remove("active");
        mainDeck.classList.remove("dragging", "dragging-row");
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        applyDeckCols(deckCols, true);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
  }
  bindSplitter(document.getElementById("splitter-map-vp"), "map-vp");
  bindSplitter(document.getElementById("splitter-vp-chat"), "vp-chat");

  // --- Preview URL, Fullscreen & Device Frame Switcher ---
  function loadPreviewUrl() {
    const raw = urlInput.value.trim();
    if (!raw) {
      state.liveUrl = "";
      webview.classList.remove("visible");
      sbCanvas.style.display = "block";
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    if (!isTrustedLoopbackUrl(normalized)) {
      const ok = window.confirm(
        `Open external URL in Live Viewport?\n\n${normalized}\n\nNote: Trace & Pick bridges are disabled for non-localhost origins.`,
      );
      if (!ok) return;
    }
    urlInput.value = normalized;
    state.liveUrl = normalized;
    sbCanvas.style.display = "none";
    webview.classList.add("visible");
    webview.src = normalized;
    flashSync(
      isTrustedLoopbackUrl(normalized)
        ? `CONNECTED · ${normalized}`
        : `EXTERNAL · ${normalized}`,
    );
  }
  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadPreviewUrl();
  });

  btnFullscreenVp.onclick = () => {
    const full = mainDeck.classList.toggle("viewport-full");
    vpFullLabel.textContent = full ? "Split View" : "Fullscreen";
    setTimeout(resizeAll, 60);
  };

  const devBtns = {
    mobile: document.getElementById("dev-mobile"),
    tablet: document.getElementById("dev-tablet"),
    desktop: document.getElementById("dev-desktop"),
  };
  function setDevice(mode) {
    viewportFrame.classList.remove("mobile", "tablet");
    viewportBody.classList.toggle("framed", mode !== "desktop");
    if (mode !== "desktop") viewportFrame.classList.add(mode);
    for (const [k, el] of Object.entries(devBtns)) {
      el.classList.toggle("active", k === mode);
    }
    setTimeout(resizeAll, 240);
  }
  devBtns.mobile.onclick = () => setDevice("mobile");
  devBtns.tablet.onclick = () => setDevice("tablet");
  devBtns.desktop.onclick = () => setDevice("desktop");

  btnAutoReload.onclick = () => {
    state.autoReload = !state.autoReload;
    btnAutoReload.textContent = state.autoReload
      ? "HOT SYNC: ON"
      : "HOT SYNC: OFF";
    btnAutoReload.classList.toggle("cyan", state.autoReload);
  };

  // --- Inspector Drawer & Policy Gate Banner (modularized in inspector-view.js) ---
  const ui = window.arkhimUi || {};
  const formatUsd = ui.formatUsd || ((v) => `$${Number(v || 0).toFixed(3)}`);
  const inspectorCtrl = window.createInspectorController({
    map,
    drawer,
    drawerTitle,
    drawerSub,
    drawerBody,
    btnWidenDrawer,
    policyBanner,
    policyBannerWhy,
    policyBannerCmd,
    backendSel,
    modelInput,
    setTargetContext,
    flashSync,
    showToast,
  });
  const { showPolicyGateBanner, openSubCoreInspector, openInspector } =
    inspectorCtrl;

  btnExpandChat.onclick = () => {
    const wide = mainDeck.classList.toggle("chat-wide");
    btnExpandChat.textContent = wide ? "Compact" : "Wide";
    btnExpandChat.classList.toggle("cyan", wide);
    scheduleResizeAll();
  };

  btnSwarmMode.onclick = async () => {
    const next = !btnSwarmMode.classList.contains("cyan");
    const cfg = await window.mission?.harnessConfig({ swarmMode: next });
    if (cfg) applyHarness(cfg);
  };

  btnServerLogs.onclick = () => {
    const open = serverLogsPanel.classList.toggle("open");
    btnServerLogs.classList.toggle("cyan", open);
    btnServerLogs.classList.remove("danger");
  };
  document.getElementById("btn-close-logs").onclick = () => {
    serverLogsPanel.classList.remove("open");
    btnServerLogs.classList.remove("cyan");
  };
  document.getElementById("btn-stop-server").onclick = () => {
    window.mission?.stopServer();
  };
  btnFixServerErr.onclick = () => {
    if (!state.lastServerStderr) return;
    const errText = state.lastServerStderr;
    btnFixServerErr.style.display = "none";
    window.mission?.harnessSend(
      `The managed dev server logged this error — diagnose and fix it, then restart the server:\n${errText}`,
    );
  };

  function appendServerLog(entry) {
    if (!entry?.text) return;
    const div = document.createElement("div");
    div.className = `srv-line ${entry.stream || "stdout"}`;
    const ts = new Date(entry.ts || Date.now()).toLocaleTimeString();
    div.textContent = `[${ts}] ${entry.text}`;
    serverLogsBody.appendChild(div);
    while (serverLogsBody.children.length > 80) {
      serverLogsBody.removeChild(serverLogsBody.firstChild);
    }
    serverLogsBody.scrollTop = serverLogsBody.scrollHeight;
    if (entry.stream === "stderr") {
      state.lastServerStderr = entry.text;
      btnFixServerErr.style.display = "inline-flex";
      if (!serverLogsPanel.classList.contains("open")) {
        btnServerLogs.classList.add("danger");
      }
    }
  }

  btnStopSteer.onclick = () => {
    window.mission?.harnessStop();
    buildCodeTail.classList.remove("show");
    buildOverlay.classList.remove("show");
    commandDock.classList.add("expanded");
    btnExpandChat.textContent = "Compact Chat";
    btnExpandChat.classList.add("cyan");
    promptInput.focus();
  };

  function onReasoning(r) {
    if (!r || !r.text) return;
    let card = state.activeReasoningCard;
    if (!card || !card.details.isConnected) {
      const details = document.createElement("details");
      details.className = "thinking-card";
      details.open = false;
      const summary = document.createElement("summary");
      const pre = document.createElement("pre");
      details.append(summary, pre);
      chatStream.appendChild(details);
      card = { details, summary, pre, parts: new Map() };
      state.activeReasoningCard = card;
    }
    card.parts.set(r.id || "main", r.text);
    const combined = Array.from(card.parts.values()).join("\n---\n");
    const stepCount = card.parts.size;
    const chars =
      combined.length >= 1000
        ? `${(combined.length / 1000).toFixed(1)}k`
        : `${combined.length}`;
    card.summary.textContent = r.streaming
      ? `Thinking live... (${stepCount} step${stepCount > 1 ? "s" : ""} · ${chars} chars)`
      : `Reasoning · ${stepCount} step${stepCount > 1 ? "s" : ""} (${chars} chars)`;
    card.pre.textContent = combined;
    card.pre.scrollTop = card.pre.scrollHeight;
    chatStream.scrollTop = chatStream.scrollHeight;
  }

  function onToolStream(t) {
    if (!t) return;
    if (!t.streaming) {
      buildCodeTail.classList.remove("show");
      return;
    }
    const kb = ((t.bytes || 0) / 1024).toFixed(1);
    buildOverlayText.textContent = `WRITING ${t.path || t.tool} · ${kb} KB`;
    buildOverlayMeta.textContent = "LIVE STREAM";
    btnStopSteer.style.display = "inline-flex";
    buildOverlay.classList.add("show");
    if (t.tail && t.tail.trim()) {
      buildCodeTail.textContent = t.tail;
      buildCodeTail.classList.add("show");
    }
  }

  // --- Streaming Chat & Command Bar ---
  function onChatMessage(msg) {
    if (!msg || !msg.text) return;
    if (msg.role === "user") {
      state.activeReasoningCard = null;
    }
    if (msg.id && state.streamBubbles.has(msg.id)) {
      const el = state.streamBubbles.get(msg.id);
      el.textContent = msg.text;
      chatStream.scrollTop = chatStream.scrollHeight;
      if (!msg.streaming) state.streamBubbles.delete(msg.id);
      return;
    }
    const div = document.createElement("div");
    div.className = `bubble ${msg.role || "assistant"}`;
    div.textContent = msg.text;
    if (msg.canContinue) {
      const row = document.createElement("div");
      row.style.marginTop = "8px";
      const btn = document.createElement("button");
      btn.className = "btn primary sm";
      btn.textContent = "Continue →";
      btn.onclick = () => {
        btn.disabled = true;
        btn.textContent = "Continuing...";
        promptInput.value =
          "Continue from where you stopped and finish the remaining steps cleanly.";
        submitPrompt();
      };
      row.appendChild(btn);
      div.appendChild(row);
    }
    chatStream.appendChild(div);
    if (msg.id && msg.streaming) state.streamBubbles.set(msg.id, div);
    chatStream.scrollTop = chatStream.scrollHeight;
  }

  function onStatus(st) {
    if (!st) return;
    state.running = Boolean(st.running);
    execStatus.classList.toggle("active", state.running);
    execText.textContent = st.text || "EXECUTING...";
    connText.textContent = state.running
      ? "AGENT EXECUTING"
      : "SYSTEM OPERATIONAL";
    opDot?.classList.toggle("active", state.running);
    btnSend.innerHTML = state.running
      ? '<svg class="ic" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
      : '<svg class="ic" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';
    btnSend.classList.toggle("stop", state.running);
    if (state.running) {
      btnStopSteer.style.display = "inline-flex";
      flashSync(st.text || "AGENT BUILDING...", true);
    } else {
      btnStopSteer.style.display = "none";
      buildCodeTail.classList.remove("show");
      viewportFrame.classList.remove("syncing");
      buildOverlay.classList.remove("show");
    }
  }

  // --- Multimodal Media Attachments (Image / Audio / Video) ---
  function renderAttachments() {
    attachRow.innerHTML = "";
    state.attachments.forEach((att, idx) => {
      const chip = document.createElement("span");
      chip.className = "attach-chip";
      chip.textContent = `[${att.kind.toUpperCase()}] ${att.name}`;
      const rm = document.createElement("button");
      rm.textContent = "✕";
      rm.onclick = () => {
        state.attachments.splice(idx, 1);
        renderAttachments();
      };
      chip.appendChild(rm);
      attachRow.appendChild(chip);
    });
  }

  async function ingestMediaFiles(fileList) {
    for (const file of Array.from(fileList || [])) {
      const mime = file.type || "";
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      const kind = mime.startsWith("image/")
        ? "image"
        : mime.startsWith("audio/")
          ? "audio"
          : mime.startsWith("video/")
            ? "video"
            : "file";
      const dataUrl = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ""));
        fr.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : "";
      let savedRelPath = null;
      if (kind === "video" || kind === "file" || file.size > 2 * 1024 * 1024) {
        const res = await window.mission?.saveAttachment({
          name: file.name,
          base64,
        });
        if (res?.ok) savedRelPath = res.savedRelPath;
      }
      state.attachments.push({
        name: file.name,
        kind,
        format: ext || "wav",
        dataUrl: kind === "image" ? dataUrl : null,
        base64: kind === "audio" ? base64 : null,
        savedRelPath,
      });
    }
    renderAttachments();
  }

  document.getElementById("btn-attach").onclick = () => mediaFileInput.click();
  mediaFileInput.onchange = () => {
    ingestMediaFiles(mediaFileInput.files);
    mediaFileInput.value = "";
  };
  promptShell.addEventListener("dragover", (e) => {
    e.preventDefault();
    promptShell.classList.add("drag-over");
  });
  promptShell.addEventListener("dragleave", () =>
    promptShell.classList.remove("drag-over"),
  );
  promptShell.addEventListener("drop", (e) => {
    e.preventDefault();
    promptShell.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) ingestMediaFiles(e.dataTransfer.files);
  });

  async function submitPrompt() {
    if (state.running) {
      window.mission?.harnessStop();
      return;
    }
    const text = promptInput.value.trim();
    if (!text && !state.attachments.length) return;
    promptInput.value = "";
    const target = state.selectedTarget;
    const atts = state.attachments.slice();
    state.attachments = [];
    renderAttachments();
    setTargetContext(null);
    await window.mission?.harnessConfig({
      backend: backendSel.value,
      model: modelInput.value.trim(),
    });
    const res = await window.mission?.harnessSend(text, target, atts);
    if (res && res.ok === false && res.error) {
      showToast(String(res.error).slice(0, 90), true);
    }
  }
  btnSend.onclick = submitPrompt;
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitPrompt();
    }
  });

  // --- Top Bar Controls & Popovers ---
  function closePopovers() {
    projectsPop.classList.remove("open");
  }
  document.getElementById("btn-projects").onclick = (e) => {
    e.stopPropagation();
    const open = !projectsPop.classList.contains("open");
    closePopovers();
    if (open) {
      projectsPop.classList.add("open");
      newProjInput.focus();
    }
  };
  document.addEventListener("click", (e) => {
    if (!projectsPop.contains(e.target)) {
      closePopovers();
    }
  });

  function updateNewProjectPreviewPath() {
    if (!newProjPreviewPath) return;
    const base =
      newProjBaseInput?.value || state.projectsBaseDir || "~/ArkhimProjects";
    const slug =
      (newProjInput?.value || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "") || "my-app";
    const sep = base.includes("\\") ? "\\" : "/";
    newProjPreviewPath.textContent = `Saves to: ${base.replace(/[\\/]+$/, "")}${sep}${slug}`;
  }
  newProjInput?.addEventListener("input", updateNewProjectPreviewPath);

  document
    .getElementById("btn-choose-proj-dir")
    ?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const res = await window.mission?.chooseProjectsDir?.();
      if (res?.ok && res.projectsBaseDir) {
        state.projectsBaseDir = res.projectsBaseDir;
        if (newProjBaseInput) newProjBaseInput.value = res.projectsBaseDir;
        updateNewProjectPreviewPath();
        showToast(`New projects will save in ${res.projectsBaseDir}`);
      }
    });

  async function createProject() {
    const name =
      newProjInput.value.trim() || `arkhim-app-${Date.now().toString(36)}`;
    const baseDir = newProjBaseInput?.value || state.projectsBaseDir || "";
    newProjInput.value = "";
    closePopovers();
    const res = await window.mission?.newProject(name, baseDir);
    if (res?.ok) {
      updateNewProjectPreviewPath();
      flashSync(`NEW PROJECT · ${res.workspaceRoot || name}`);
      showToast(`Created in ${res.workspaceRoot || name}`);
    }
  }
  document.getElementById("btn-create-proj").onclick = createProject;
  newProjInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") createProject();
  });
  document.getElementById("btn-open-folder").onclick = async () => {
    closePopovers();
    const res = await window.mission?.openProjectDialog();
    if (res?.ok) {
      flashSync(`OPENED · ${res.workspaceRoot}`);
    }
  };

  function resetWorkspaceUi() {
    map.clear();
    chatStream.innerHTML = "";
    setTargetContext(null);
    state.sandboxStage = 0;
    fixErrorBtn.classList.remove("show");
    drawer.classList.remove("open");
    updateCounters();
  }

  btnRewind.onclick = async () => {
    const res = await window.mission?.undo();
    if (res?.ok) {
      window.arkhimSfx?.playForEvent("undo");
      if (Array.isArray(res.removed) && res.removed.length) {
        map.pruneDeletedFiles(res.removed);
      }
      const arch = await window.mission?.getArchitecture?.();
      if (arch) {
        map.setArchitecture(arch);
        if (
          map.focusedCore &&
          !(arch.cores?.[map.focusedCore]?.subCores || []).length
        ) {
          map.surfaceToRoot();
        }
      }
      drawer.classList.remove("open");
      updateCounters();
      if (mapViewMode === "behavior") refreshBehaviorGraph();
      flashSync(
        `REWOUND ${res.restored.length} FILE(S)${res.removed?.length ? ` · REMOVED ${res.removed.length}` : ""}`,
      );
      if (state.liveUrl) {
        try {
          webview.reload();
        } catch {}
      }
    } else {
      flashSync("NO CHECKPOINTS TO REWIND");
    }
  };

  btnDiveMode.onclick = () => {
    const active = !btnDiveMode.classList.contains("active");
    btnDiveMode.classList.toggle("active", active);
    map.setDiveMode(active);
    window.arkhimSfx?.playForEvent("dive");
  };
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      btnDiveMode.click();
    }
  });

  // --- Dashboard Views (modularized in dashboard-views.js) ---
  const localUrlWrap = document.getElementById("local-url-wrap");
  const apiKeyRow = document.getElementById("api-key-row");
  const localBaseUrlInput = document.getElementById("local-base-url");
  const skillsListEl = document.getElementById("skills-list");

  const dashboardCtrl = window.createDashboardController({
    monoFont: MONO,
    chatStream,
    promptInput,
    modelInput,
    switchView,
    submitPrompt,
    applyHarness,
    showToast,
  });
  const { refreshDashboardView, refreshGitStatus } = dashboardCtrl;

  backendSel.onchange = () =>
    window.mission?.harnessConfig({ backend: backendSel.value }).then((cfg) => {
      applyHarness(cfg);
      showToast(`Provider switched to ${backendSel.value}`);
    });
  modelInput.onchange = () =>
    window.mission?.harnessConfig({ model: modelInput.value }).then((cfg) => {
      applyHarness(cfg);
      showToast(`Model updated: ${modelInput.value}`);
    });
  document.getElementById("btn-save-key").onclick = () => {
    const val = keyInput.value.trim();
    if (!val) {
      showToast("Paste an API key before saving", true);
      return;
    }
    window.mission?.harnessConfig({ apiKey: val }).then((cfg) => {
      applyHarness(cfg);
      keyInput.value = "";
      keyTestFeedback.textContent = "Key saved & encrypted in OS keystore.";
      keyTestFeedback.style.color = "#ffffff";
      showToast("API key encrypted & saved ✓");
    });
  };
  document.getElementById("btn-remove-key").onclick = async () => {
    const cfg = await window.mission?.removeApiKey?.();
    if (cfg) applyHarness(cfg);
    keyTestFeedback.textContent = "Saved API key removed.";
    keyTestFeedback.style.color = "#a1a1aa";
    showToast("Saved API key removed");
  };
  document.getElementById("btn-test-key").onclick = async () => {
    keyTestFeedback.textContent = "Testing connection...";
    keyTestFeedback.style.color = "#a1a1aa";
    const r = await window.mission?.testConnection?.();
    if (r?.ok) {
      keyTestFeedback.textContent = r.detail || "Connection verified ✓";
      keyTestFeedback.style.color = "#ffffff";
      showToast("Provider connection verified ✓");
    } else {
      keyTestFeedback.textContent = r?.detail || "Connection failed";
      keyTestFeedback.style.color = "#fda4af";
      showToast("Connection check failed", true);
    }
  };

  // Zero-JSON Runtime Defaults Controls (Instant Save + Toast Feedback)
  choicePills?.querySelectorAll(".effort-pill").forEach((btn) => {
    btn.onclick = () => {
      const ch = btn.getAttribute("data-choice");
      window.mission?.harnessConfig({ arkhimChoice: ch }).then((cfg) => {
        applyHarness(cfg);
        showToast(`ARKHIM Choices: ${ch.toUpperCase()}`);
      });
    };
  });
  setMaxSpend?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ maxRunSpendUsd: Number(setMaxSpend.value) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(
          `Safety Spend Cap: $${Number(cfg.maxRunSpendUsd).toFixed(2)} / run`,
        );
      });
  });
  effortPills?.querySelectorAll(".effort-pill").forEach((btn) => {
    btn.onclick = () => {
      const eff = btn.getAttribute("data-effort");
      window.mission?.harnessConfig({ reasoningEffort: eff }).then((cfg) => {
        applyHarness(cfg);
        showToast(`Reasoning effort: ${eff.toUpperCase()}`);
      });
    };
  });
  setMaxTurns?.addEventListener("input", () => {
    valMaxTurns.textContent = setMaxTurns.value;
  });
  setMaxTurns?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ maxTurns: Number(setMaxTurns.value) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(`Max harness steps: ${cfg.maxTurns}`);
      });
  });
  setTemperature?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ temperature: Number(setTemperature.value) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(`Temperature: ${cfg.temperature}`);
      });
  });
  setMaxTokens?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ maxTokens: Number(setMaxTokens.value) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(`Max tokens: ${cfg.maxTokens}`);
      });
  });
  setConcurrency?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ concurrencyLimit: Number(setConcurrency.value) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(`Swarm parallelism: ${cfg.concurrencyLimit}`);
      });
  });
  setAutoVerify?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ autoVerify: Boolean(setAutoVerify.checked) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(
          cfg.autoVerify
            ? "Deterministic Auto-Verify enabled"
            : "Auto-Verify paused",
        );
      });
  });
  setMemoryEnabled?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ memoryEnabled: Boolean(setMemoryEnabled.checked) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(
          cfg.memoryEnabled
            ? "Persistent memory enabled"
            : "Persistent memory disabled",
        );
      });
  });
  if (setSfxEnabled && window.arkhimSfx) {
    setSfxEnabled.checked = Boolean(window.arkhimSfx.isEnabled());
  }
  setSfxEnabled?.addEventListener("change", () => {
    const on = window.arkhimSfx?.setEnabled(Boolean(setSfxEnabled.checked));
    showToast(on ? "Audio SFX enabled" : "Audio SFX muted");
  });
  setDockerSandbox?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ dockerSandbox: Boolean(setDockerSandbox.checked) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(
          cfg.dockerSandbox
            ? `Docker sandbox enabled (${cfg.dockerImage})`
            : "Docker sandbox disabled (host shell)",
        );
      });
  });
  setDockerImage?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ dockerImage: setDockerImage.value.trim() })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(`Sandbox image: ${cfg.dockerImage}`);
      });
  });
  setDockerNetNone?.addEventListener("change", () => {
    window.mission
      ?.harnessConfig({ dockerNetworkNone: Boolean(setDockerNetNone.checked) })
      .then((cfg) => {
        applyHarness(cfg);
        showToast(
          cfg.dockerNetworkNone
            ? "Container network air-gapped (--network=none)"
            : "Container network enabled",
        );
      });
  });

  document.getElementById("btn-new-chat").onclick = () => {
    chatStream.innerHTML = "";
    window.mission?.harnessReset();
    showToast("Started fresh chat session");
  };
  document.getElementById("btn-reset-cam").onclick = () => {
    map.resetCamera();
  };

  function applyUsage(u) {
    if (!u) return;
    const view = u.active || u;
    const totalNum = Number(view.totalTokens || 0);
    const cachedNum = Number(view.cachedTokens || 0);
    const netNum = Math.max(0, totalNum - cachedNum);
    const cachedPct =
      totalNum > 0 ? Math.min(99, Math.round((cachedNum / totalNum) * 100)) : 0;
    const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
    telTok.textContent =
      cachedPct >= 10 ? `${fmtK(netNum)} net` : fmtK(totalNum);
    telCost.textContent =
      cachedPct >= 10
        ? `${formatUsd(view.costUsd)} · ${cachedPct}% cached`
        : formatUsd(view.costUsd);
    if (view.lastLatencyMs != null) {
      telLat.textContent = `${(Number(view.lastLatencyMs) / 1000).toFixed(1)}s`;
    }
    const pill = telTok.closest(".telemetry-pill");
    if (pill && u.byModel) {
      const lines = Object.entries(u.byModel).map(
        ([m, s]) =>
          `${m}: ${s.totalTokens} tok${s.cachedTokens ? ` (${s.cachedTokens} cached)` : ""} (${formatUsd(s.costUsd)})`,
      );
      pill.title =
        lines.length > 0
          ? `Active: ${u.activeModel || ""}\n${lines.join("\n")}\nSession total: ${u.totalTokens} tok${u.cachedTokens ? ` · ${u.cachedTokens} cached` : ""} (${formatUsd(u.costUsd)})`
          : "Live token & cost telemetry";
    }
    if (u.checkpoints != null) {
      rewindLabel.textContent =
        u.checkpoints > 0 ? `Rewind (${u.checkpoints})` : "Rewind";
    }
  }

  function applyHarness(cfg) {
    if (!cfg) return;
    const effBackend =
      cfg.backend === "arkhim" ? "openrouter" : cfg.backend || "openrouter";
    if (effBackend) {
      backendSel.value = effBackend;
      if (localUrlWrap) {
        localUrlWrap.style.display = effBackend === "local" ? "grid" : "none";
      }
      if (apiKeyRow) {
        apiKeyRow.style.opacity =
          effBackend === "claude" || effBackend === "codex" ? "0.45" : "1";
      }
    }
    if (cfg.localBaseUrl) localBaseUrlInput.value = cfg.localBaseUrl;
    if (cfg.model) {
      modelInput.value = cfg.model;
      if (topModelSub) {
        const choiceLabel =
          cfg.arkhimChoice &&
          cfg.arkhimChoice !== "custom" &&
          effBackend === "openrouter"
            ? `ARKHIM ${cfg.arkhimChoice.toUpperCase()}`
            : cfg.model.split("/").pop();
        topModelSub.textContent = `${effBackend} · ${choiceLabel}`;
      }
    }
    if (cfg.arkhimChoice && choicePills) {
      choicePills.querySelectorAll(".effort-pill").forEach((b) => {
        b.classList.toggle(
          "active",
          b.getAttribute("data-choice") === cfg.arkhimChoice,
        );
      });
    }
    if (cfg.maxRunSpendUsd != null && setMaxSpend) {
      setMaxSpend.value = Number(cfg.maxRunSpendUsd).toFixed(2);
    }
    if (cfg.maxTurns != null && setMaxTurns) {
      setMaxTurns.value = String(cfg.maxTurns);
      valMaxTurns.textContent = String(cfg.maxTurns);
    }
    if (cfg.temperature != null && setTemperature) {
      setTemperature.value = String(cfg.temperature);
    }
    if (cfg.maxTokens != null && setMaxTokens) {
      setMaxTokens.value = String(cfg.maxTokens);
    }
    if (cfg.concurrencyLimit != null && setConcurrency) {
      setConcurrency.value = String(cfg.concurrencyLimit);
    }
    if (cfg.memoryEnabled != null && setMemoryEnabled) {
      setMemoryEnabled.checked = Boolean(cfg.memoryEnabled);
    }
    if (cfg.autoVerify != null && setAutoVerify) {
      setAutoVerify.checked = Boolean(cfg.autoVerify);
    }
    if (cfg.dockerSandbox != null && setDockerSandbox) {
      setDockerSandbox.checked = Boolean(cfg.dockerSandbox);
    }
    if (cfg.dockerImage && setDockerImage) {
      setDockerImage.value = cfg.dockerImage;
    }
    if (cfg.dockerNetworkNone != null && setDockerNetNone) {
      setDockerNetNone.checked = Boolean(cfg.dockerNetworkNone);
    }
    if (cfg.reasoningEffort && effortPills) {
      effortPills.querySelectorAll(".effort-pill").forEach((b) => {
        b.classList.toggle(
          "active",
          b.getAttribute("data-effort") === cfg.reasoningEffort,
        );
      });
    }
    if (Array.isArray(cfg.skills)) {
      skillsListEl.innerHTML = "";
      for (const sk of cfg.skills) {
        const card = document.createElement("div");
        card.className = "ev-item";
        card.style.display = "flex";
        card.style.alignItems = "center";
        card.style.justifyContent = "space-between";
        card.style.gap = "12px";
        const infoWrap = document.createElement("div");
        infoWrap.style.minWidth = "0";
        const nameEl = document.createElement("div");
        nameEl.style.fontSize = "12px";
        nameEl.style.fontWeight = "600";
        nameEl.style.color = "#ffffff";
        nameEl.textContent =
          sk.source === "workspace"
            ? `${sk.name} (Workspace — requires approval)`
            : String(sk.name || "");
        const descEl = document.createElement("div");
        descEl.style.fontSize = "11px";
        descEl.style.color = "#71717a";
        descEl.style.marginTop = "2px";
        descEl.textContent = String(sk.description || "");
        infoWrap.appendChild(nameEl);
        infoWrap.appendChild(descEl);
        card.appendChild(infoWrap);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "arkhim-checkbox";
        cb.checked = Boolean(sk.enabled);
        cb.onchange = () =>
          window.mission?.toggleSkill(sk.id, cb.checked).then(applyHarness);
        card.appendChild(cb);
        skillsListEl.appendChild(card);
      }
    }
    btnSwarmMode.textContent = cfg.swarmMode ? "Swarm: ON" : "Swarm: Off";
    btnSwarmMode.classList.toggle("cyan", Boolean(cfg.swarmMode));
    keyInput.placeholder = cfg.apiKeyPreview || "sk-or-v1-...";
    keyStatusLabel.textContent = cfg.hasApiKey
      ? "Write-only. Saved & encrypted in OS keystore."
      : "No API key configured yet.";
    keyStatusLabel.style.color = cfg.hasApiKey ? "#d4d4d8" : "#fda4af";
    applyUsage({ ...(cfg.usage || {}), checkpoints: cfg.checkpoints });

    if (Array.isArray(cfg.recentProjects)) {
      recentList.innerHTML = "";
      if (splashRecents) splashRecents.innerHTML = "";
      for (const p of cfg.recentProjects) {
        const b = document.createElement("button");
        b.className = "recent-item";
        b.textContent = `${p.name} — ${p.path}`;
        b.onclick = async () => {
          closePopovers();
          await window.mission?.openProjectPath(p.path);
        };
        recentList.appendChild(b);

        if (splashRecents && splashRecents.children.length < 4) {
          const pill = document.createElement("button");
          pill.className = "splash-recent-pill";
          pill.textContent = p.name;
          pill.title = p.path;
          pill.onclick = async () => {
            await window.mission?.openProjectPath(p.path);
            enterApp("harness");
          };
          splashRecents.appendChild(pill);
        }
      }
    }
  }

  function applyInfo(info) {
    if (!info) return;
    const switchedWorkspace =
      Boolean(info.workspaceRoot) &&
      info.workspaceRoot !== state.activeWorkspaceRoot;
    if (switchedWorkspace) {
      state.activeWorkspaceRoot = info.workspaceRoot;
      resetWorkspaceUi();
      state.chatRestoredFor = "";
      if (info.defaultPreviewUrl) {
        urlInput.value = info.defaultPreviewUrl;
        loadPreviewUrl();
      } else {
        urlInput.value = "";
        loadPreviewUrl();
      }
      // If a real user project is already built on boot, open directly into Harness if user dismissed splash or wants quick access
      const hasPreview = Boolean(info.defaultPreviewUrl);
      if (btnEnterHarnessEl && hasPreview) {
        btnEnterHarnessEl.title = `Resume workspace and live preview (${info.workspaceRoot})`;
      }
    }
    if (info.projectsBaseDir) {
      state.projectsBaseDir = info.projectsBaseDir;
      if (newProjBaseInput) newProjBaseInput.value = info.projectsBaseDir;
      updateNewProjectPreviewPath();
    }
    const btnRunDev = document.getElementById("btn-run-dev");
    if (btnRunDev) {
      if (info.detectedDevCmd) {
        btnRunDev.style.display = "inline-flex";
        btnRunDev.textContent = `▶ ${info.detectedDevCmd}`;
        btnRunDev.onclick = async () => {
          showToast(`Starting ${info.detectedDevCmd}...`);
          const res = await window.mission?.startDevServer(info.detectedDevCmd);
          if (res?.ok && res.url) {
            urlInput.value = res.url;
            loadPreviewUrl();
            showToast(`Dev server live at ${res.url}`);
          } else if (res?.error) {
            showToast(res.error, true);
          }
        };
      } else {
        btnRunDev.style.display = "none";
      }
    }
    const demoList = document.getElementById("demo-list");
    if (demoList && Array.isArray(info.demos)) {
      demoList.innerHTML = "";
      for (const d of info.demos) {
        const b = document.createElement("button");
        b.className = "recent-item";
        b.textContent = d.name;
        b.title = d.desc;
        b.onclick = async () => {
          closePopovers();
          await window.mission?.openProjectPath(d.dir);
          enterApp("harness");
          showToast(`Loaded ${d.name}`);
        };
        demoList.appendChild(b);
      }
    }
    const shortWs = String(info.workspaceRoot || "")
      .split(/[\\/]/)
      .filter(Boolean)
      .pop();
    projectNameEl.textContent = shortWs || "workspace";
    if (btnEnterHarnessEl && shortWs) {
      btnEnterHarnessEl.innerHTML = `RESUME: ${ui.escapeHtml ? ui.escapeHtml(shortWs.toUpperCase()) : shortWs.toUpperCase()} <span>→</span>`;
    }
    if (info.architecture) {
      map.setArchitecture(info.architecture);
      updateCounters();
    }
    if (info.harness) {
      applyHarness(info.harness);
      // Restore saved per-project chat history once per workspace switch
      if (
        info.workspaceRoot &&
        state.chatRestoredFor !== info.workspaceRoot &&
        Array.isArray(info.harness.chatHistory)
      ) {
        state.chatRestoredFor = info.workspaceRoot;
        chatStream.innerHTML = "";
        for (const msg of info.harness.chatHistory) {
          onChatMessage(msg);
        }
      }
      if (
        Array.isArray(info.harness.serverLogs) &&
        !serverLogsBody.children.length
      ) {
        for (const l of info.harness.serverLogs) appendServerLog(l);
      }
    }
  }

  if (window.mission) {
    window.mission.onEvent(onMissionEvent);
    window.mission.onInit(applyInfo);
    window.mission.onChat(onChatMessage);
    window.mission.onReasoning(onReasoning);
    window.mission.onToolStream(onToolStream);
    window.mission.onServerLog(appendServerLog);
    window.mission.onCaptureRequest?.(async (req) => {
      const res = await captureViewportPng();
      window.mission.sendCaptureReply(req.reqId, res);
    });
    window.mission.onStatus(onStatus);
    window.mission.onUsage(applyUsage);
    window.mission.onPreview((p) => {
      if (p?.url) {
        urlInput.value = p.url;
        loadPreviewUrl();
      }
    });
    window.mission.getInfo().then(applyInfo);
  }
})();
