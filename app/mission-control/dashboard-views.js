// ARKHIM Dashboard Views Controller (Runs & Swarm, Memory & Skills, Ship & Packages,
// Tools & Policy Audit, Runtime Diagnostics & Local Model Auto-Scan).
// Loaded before mission.js; exposes window.createDashboardController(deps).
(function initDashboardViews(root) {
  function createDashboardController({
    monoFont,
    chatStream,
    promptInput,
    modelInput,
    switchView,
    submitPrompt,
    applyHarness,
    showToast,
  }) {
    const ui = root.arkhimUi || {};
    const escapeHtml =
      ui.escapeHtml ||
      ((s) =>
        String(s ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;"));
    const formatUsd = ui.formatUsd || ((v) => `$${Number(v || 0).toFixed(3)}`);
    const humanGitStatus = ui.humanGitStatus || ((c) => String(c || "Changed"));

    const localBaseUrlInput = document.getElementById("local-base-url");
    const localModelsList = document.getElementById("local-models-list");
    const gitBranchPill = document.getElementById("git-branch-pill");
    const gitStatusExplain = document.getElementById("git-status-explain");
    const gitInitRow = document.getElementById("git-init-row");
    const gitRemotePill = document.getElementById("git-remote-pill");
    const gitChangesPill = document.getElementById("git-changes-pill");
    const gitChangesList = document.getElementById("git-changes-list");
    const gitRemoteInput = document.getElementById("git-remote-input");
    const gitCommitMsg = document.getElementById("git-commit-msg");
    const gitOutput = document.getElementById("git-output");
    const btnGitCommit = document.getElementById("btn-git-commit");
    const btnGitPush = document.getElementById("btn-git-push");
    const pkgStackBadge = document.getElementById("pkg-stack-badge");
    const pkgManagerSel = document.getElementById("pkg-manager");
    const pkgNameInput = document.getElementById("pkg-name");
    const pkgOutput = document.getElementById("pkg-output");
    const toolsCatalogGrid = document.getElementById("tools-catalog-grid");
    const toolsSearch = document.getElementById("tools-search");
    const policyHistoryList = document.getElementById("policy-history-list");
    const auditChainBadge = document.getElementById("audit-chain-badge");
    const verifyHistoryList = document.getElementById("verify-history-list");
    const btnExportDiag = document.getElementById("btn-export-diag");
    const diagOutput = document.getElementById("diag-output");
    const dockerStatusPill = document.getElementById("docker-status-pill");
    const btnCheckDocker = document.getElementById("btn-check-docker");
    const updaterStatusPill = document.getElementById("updater-status-pill");
    const updaterDetail = document.getElementById("updater-detail");
    const btnCheckUpdates = document.getElementById("btn-check-updates");
    const btnDownloadUpdate = document.getElementById("btn-download-update");
    const btnInstallUpdate = document.getElementById("btn-install-update");
    const runsEmptyState = document.getElementById("runs-empty-state");
    const runsTable = document.getElementById("runs-table");
    const runsTableBody = document.getElementById("runs-table-body");
    const runsFilterScope = document.getElementById("runs-filter-scope");
    const runsSortBy = document.getElementById("runs-sort-by");
    const runsSearch = document.getElementById("runs-search");
    const memoryCanvas = document.getElementById("memory-canvas");
    const memoryNodeDetail = document.getElementById("memory-node-detail");
    const memoryRecordsList = document.getElementById("memory-records-list");
    const memorySearch = document.getElementById("memory-search");

    let cachedTools = [];
    let cachedRuns = [];
    let cachedSessionCost = 0;
    let cachedMemoryRecords = [];
    let cachedSkills = [];
    let userPickedPkgManager = false;
    let memNodes = [];
    let memEdges = [];
    let memHoveredIdx = -1;
    let memSelectedIdx = -1;
    let memAnimTimer = null;

    function tokenizeMemWords(txt) {
      return new Set(
        String(txt || "")
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4),
      );
    }

    function selectMemoryNode(idx) {
      memSelectedIdx = idx;
      renderMemoryGraphFrame();
      if (!memoryNodeDetail) return;
      const node = memNodes[idx];
      if (!node) {
        memoryNodeDetail.classList.remove("open");
        memoryNodeDetail.innerHTML = "";
        return;
      }
      const linked = memEdges
        .filter((e) => e.a === idx || e.b === idx)
        .map((e) => memNodes[e.a === idx ? e.b : e.a]?.title)
        .filter(Boolean);
      const timeStr = node.ts ? new Date(node.ts).toLocaleString() : "Active";
      memoryNodeDetail.classList.add("open");
      memoryNodeDetail.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div>
            <span class="pill-tag" style="margin-right:8px">${escapeHtml(node.kindLabel)}</span>
            <strong style="color:#ffffff;font-family:Consolas,monospace;font-size:12px">${escapeHtml(node.title)}</strong>
          </div>
          <span style="font-family:Consolas,monospace;font-size:10.5px;color:#71717a">${escapeHtml(timeStr)} · ${linked.length} neural link(s)</span>
        </div>
        <div style="font-size:12px;color:#d4d4d8;line-height:1.5;max-height:110px;overflow-y:auto;user-select:text">${escapeHtml(node.fullText)}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="font-family:Consolas,monospace;font-size:10px;color:#71717a">Connected: ${linked.slice(0, 4).map(escapeHtml).join(" · ") || "Context Hub"}</span>
          ${node.fullText ? '<button class="btn sm primary" id="btn-mem-reuse">Load in Harness Chat</button>' : ""}
        </div>
      `;
      document
        .getElementById("btn-mem-reuse")
        ?.addEventListener("click", () => {
          switchView("harness");
          promptInput.value = node.fullText.slice(0, 500);
          promptInput.focus();
        });
    }

    function extractFileRefs(txt) {
      const matches =
        String(txt || "").match(
          /\b[a-zA-Z0-9_./-]+\.(?:js|ts|jsx|tsx|html|css|json|py|rs|md|sql|toml|yaml|yml)\b/g,
        ) || [];
      return [...new Set(matches.map((m) => m.replace(/^\.?\//, "")))];
    }

    function computeStrataLayout(w, h) {
      const padX = 16;
      const topY = 34;
      const usableH = Math.max(120, h - topY - 26);
      const colGap = 24;
      const colW = Math.max(96, (w - padX * 2 - colGap * 2) / 3);
      const colX = [padX, padX + colW + colGap, padX + (colW + colGap) * 2];
      const byCol = [[], [], []];
      memNodes.forEach((n, i) => byCol[n.col].push(i));

      const boxes = new Array(memNodes.length);
      for (let c = 0; c < 3; c++) {
        const list = byCol[c];
        const count = list.length;
        const rowH = Math.min(
          26,
          Math.max(18, usableH / Math.max(1, count) - 5),
        );
        const totalH = count * rowH + Math.max(0, count - 1) * 5;
        const startY = topY + Math.max(0, (usableH - totalH) / 2);
        list.forEach((idx, r) => {
          const y = startY + r * (rowH + 5);
          boxes[idx] = {
            x: colX[c],
            y,
            w: colW,
            h: rowH,
            cy: y + rowH / 2,
          };
        });
      }
      return { colX, colW, boxes };
    }

    function renderMemoryGraphFrame() {
      if (!memoryCanvas) return;
      const dpr = root.devicePixelRatio || 1;
      const rect = memoryCanvas.getBoundingClientRect();
      const w = Math.max(360, rect.width || 680);
      const h = Math.max(220, Math.round(rect.height) || 240);
      if (
        memoryCanvas.width !== Math.round(w * dpr) ||
        memoryCanvas.height !== Math.round(h * dpr)
      ) {
        memoryCanvas.width = Math.round(w * dpr);
        memoryCanvas.height = Math.round(h * dpr);
      }
      const ctx = memoryCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#030305";
      ctx.fillRect(0, 0, w, h);

      if (!memNodes.length) {
        ctx.font = `500 11px ${monoFont}`;
        ctx.fillStyle = "#52525b";
        ctx.textAlign = "center";
        ctx.fillText("Workspace memory is empty", w / 2, h / 2);
        return;
      }

      const { colX, colW, boxes } = computeStrataLayout(w, h);
      const headers = [
        "01 · PROMPTS",
        "02 · MODULES / FILES",
        "03 · DECISIONS",
      ];
      ctx.font = `600 9.5px ${monoFont}`;
      ctx.textAlign = "left";
      for (let c = 0; c < 3; c++) {
        ctx.fillStyle = "#71717a";
        ctx.fillText(headers[c], colX[c] + 2, 18);
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colX[c], 24);
        ctx.lineTo(colX[c] + colW, 24);
        ctx.stroke();
      }

      const activeIdx = memHoveredIdx >= 0 ? memHoveredIdx : memSelectedIdx;
      const connected = new Set();
      if (activeIdx >= 0) {
        connected.add(activeIdx);
        for (const e of memEdges) {
          if (e.a === activeIdx) connected.add(e.b);
          if (e.b === activeIdx) connected.add(e.a);
        }
      }

      // Smooth cubic bezier provenance links between strata columns
      for (const edge of memEdges) {
        const a = boxes[edge.a];
        const b = boxes[edge.b];
        if (!a || !b) continue;
        const hi =
          activeIdx >= 0 && (edge.a === activeIdx || edge.b === activeIdx);
        const dim = activeIdx >= 0 && !hi;
        const x1 = a.x + a.w;
        const y1 = a.cy;
        const x2 = b.x;
        const y2 = b.cy;
        const midX = (x1 + x2) / 2;
        ctx.strokeStyle = hi
          ? "rgba(255,255,255,0.65)"
          : dim
            ? "rgba(255,255,255,0.03)"
            : "rgba(255,255,255,0.12)";
        ctx.lineWidth = hi ? 1.4 : 0.85;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.bezierCurveTo(midX, y1, midX, y2, x2, y2);
        ctx.stroke();
      }

      // Crisp readable monochrome pill nodes
      const maxChars = Math.max(12, Math.floor((colW - 22) / 6.3));
      for (let i = 0; i < memNodes.length; i++) {
        const n = memNodes[i];
        const b = boxes[i];
        if (!b) continue;
        const isSel = i === memSelectedIdx;
        const isHov = i === memHoveredIdx;
        const isLinked = activeIdx >= 0 && connected.has(i);
        const isDim = activeIdx >= 0 && !isLinked;

        ctx.fillStyle =
          isSel || isHov ? "#16161c" : isLinked ? "#101015" : "#09090c";
        ctx.strokeStyle =
          isSel || isHov
            ? "rgba(255,255,255,0.62)"
            : isLinked
              ? "rgba(255,255,255,0.28)"
              : isDim
                ? "rgba(255,255,255,0.05)"
                : "rgba(255,255,255,0.12)";
        ctx.lineWidth = isSel || isHov ? 1.2 : 1;

        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, 6);
        ctx.fill();
        ctx.stroke();

        // Status dot
        ctx.fillStyle = isDim
          ? "rgba(255,255,255,0.16)"
          : n.col === 0
            ? "#ffffff"
            : n.col === 1
              ? "#a1a1aa"
              : "#71717a";
        ctx.beginPath();
        ctx.arc(b.x + 9, b.cy, 2.3, 0, Math.PI * 2);
        ctx.fill();

        // Truncated readable label
        const label =
          n.title.length > maxChars
            ? `${n.title.slice(0, maxChars - 1)}…`
            : n.title;
        ctx.font = `500 10px ${monoFont}`;
        ctx.fillStyle = isDim
          ? "rgba(255,255,255,0.24)"
          : isSel || isHov
            ? "#ffffff"
            : "#d4d4d8";
        ctx.textAlign = "left";
        ctx.fillText(label, b.x + 17, b.cy + 3.5);
      }

      // Footer hint
      ctx.font = `500 9.5px ${monoFont}`;
      ctx.fillStyle = "#52525b";
      ctx.textAlign = "left";
      ctx.fillText(
        `${memNodes.length} strata nodes · ${memEdges.length} provenance links · hover to trace · click to inspect`,
        16,
        h - 8,
      );
    }

    function drawMemoryGraph(records = []) {
      if (!memoryCanvas) return;
      if (memAnimTimer) {
        clearInterval(memAnimTimer);
        memAnimTimer = null;
      }
      memNodes = [];
      memEdges = [];
      memHoveredIdx = -1;
      memSelectedIdx = -1;

      const slice = (records || []).slice(0, 30);
      if (!slice.length) {
        if (memoryNodeDetail) {
          memoryNodeDetail.classList.remove("open");
          memoryNodeDetail.innerHTML = "";
        }
        renderMemoryGraphFrame();
        return;
      }

      const prompts = [];
      const decisions = [];
      const fileMap = new Map();

      slice.forEach((r, idx) => {
        const text = String(r.text || "").trim();
        if (!text) return;
        const files = extractFileRefs(text);
        if (r.role === "user") {
          if (prompts.length < 6) prompts.push({ r, text, files, turn: idx });
        } else {
          if (decisions.length < 6)
            decisions.push({ r, text, files, turn: idx });
        }
        for (const f of files) {
          const base = f.split("/").pop();
          if (!fileMap.has(base) && fileMap.size < 7) {
            fileMap.set(base, { path: f, count: 1, ts: r.ts });
          } else if (fileMap.has(base)) {
            fileMap.get(base).count += 1;
          }
        }
      });

      const promptIdx = [];
      for (const p of prompts) {
        promptIdx.push(memNodes.length);
        memNodes.push({
          col: 0,
          role: "user",
          ts: p.r.ts,
          kindLabel: "PROMPT",
          title: p.text.replace(/\s+/g, " ").slice(0, 64),
          fullText: p.text,
          files: p.files,
          words: tokenizeMemWords(p.text),
        });
      }

      const fileNodeByBase = new Map();
      for (const [base, info] of fileMap.entries()) {
        fileNodeByBase.set(base, memNodes.length);
        memNodes.push({
          col: 1,
          role: "module",
          ts: info.ts,
          kindLabel: `FILE · ${info.count}x`,
          title: base,
          fullText: `Referenced module: ${info.path} (${info.count} mention${info.count > 1 ? "s" : ""} in workspace memory)`,
          words: tokenizeMemWords(info.path),
        });
      }

      const decisionIdx = [];
      for (const d of decisions) {
        decisionIdx.push(memNodes.length);
        memNodes.push({
          col: 2,
          role: "assistant",
          ts: d.r.ts,
          kindLabel: "DECISION",
          title: d.text.replace(/\s+/g, " ").slice(0, 64),
          fullText: d.text,
          files: d.files,
          words: tokenizeMemWords(d.text),
        });
      }

      // Connect Prompts -> Files and Files -> Decisions
      const edgeSet = new Set();
      const addEdge = (a, b) => {
        const key = `${a}:${b}`;
        if (a >= 0 && b >= 0 && !edgeSet.has(key)) {
          edgeSet.add(key);
          memEdges.push({ a, b });
        }
      };

      for (const pi of promptIdx) {
        const pn = memNodes[pi];
        let linkedFile = false;
        for (const f of pn.files || []) {
          const fi = fileNodeByBase.get(f.split("/").pop());
          if (fi !== undefined) {
            addEdge(pi, fi);
            linkedFile = true;
          }
        }
        if (!linkedFile && decisionIdx.length) {
          // Pair prompt to nearest decision by index
          const pos = promptIdx.indexOf(pi);
          const di = decisionIdx[Math.min(pos, decisionIdx.length - 1)];
          if (fileNodeByBase.size) {
            const firstFile = Array.from(fileNodeByBase.values())[
              pos % fileNodeByBase.size
            ];
            addEdge(pi, firstFile);
            addEdge(firstFile, di);
          } else {
            addEdge(pi, di);
          }
        }
      }

      for (const di of decisionIdx) {
        const dn = memNodes[di];
        for (const f of dn.files || []) {
          const fi = fileNodeByBase.get(f.split("/").pop());
          if (fi !== undefined) addEdge(fi, di);
        }
      }

      renderMemoryGraphFrame();
    }

    if (memoryCanvas) {
      const hitNodeAt = (clientX, clientY) => {
        const rect = memoryCanvas.getBoundingClientRect();
        const w = Math.max(360, rect.width || 680);
        const h = Math.max(220, Math.round(rect.height) || 240);
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const { boxes } = computeStrataLayout(w, h);
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i];
          if (
            b &&
            mx >= b.x &&
            mx <= b.x + b.w &&
            my >= b.y &&
            my <= b.y + b.h
          ) {
            return i;
          }
        }
        return -1;
      };
      memoryCanvas.addEventListener("mousemove", (e) => {
        const hit = hitNodeAt(e.clientX, e.clientY);
        if (hit !== memHoveredIdx) {
          memHoveredIdx = hit;
          renderMemoryGraphFrame();
        }
      });
      memoryCanvas.addEventListener("mouseleave", () => {
        if (memHoveredIdx !== -1) {
          memHoveredIdx = -1;
          renderMemoryGraphFrame();
        }
      });
      memoryCanvas.addEventListener("click", (e) => {
        const hit = hitNodeAt(e.clientX, e.clientY);
        selectMemoryNode(hit);
      });
    }

    function renderToolsCatalog(filterText = "") {
      if (!toolsCatalogGrid) return;
      const q = String(filterText || "")
        .trim()
        .toLowerCase();
      const list = cachedTools.filter(
        (t) =>
          !q ||
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q),
      );
      toolsCatalogGrid.innerHTML = "";
      for (const t of list) {
        const card = document.createElement("div");
        card.className = "tool-card";
        card.innerHTML = `
          <div>
            <div class="tool-card-name">${escapeHtml(t.name)}</div>
            <div class="tool-card-desc" style="margin-top:6px">${escapeHtml(t.description)}</div>
          </div>
          <div class="tool-card-foot">
            <span>● Registered</span>
            <span style="color:${t.policyGated ? "#fda4af" : "#71717a"}">${t.policyGated ? "Policy Gate required" : "Auto-allowed in workspace"}</span>
          </div>
        `;
        toolsCatalogGrid.appendChild(card);
      }
    }
    toolsSearch?.addEventListener("input", () =>
      renderToolsCatalog(toolsSearch.value),
    );

    function renderRunsTable() {
      if (!runsEmptyState || !runsTable || !runsTableBody) return;
      if (!cachedRuns.length) {
        runsEmptyState.style.display = "flex";
        runsTable.style.display = "none";
        return;
      }
      runsEmptyState.style.display = "none";
      runsTable.style.display = "table";

      const scope = runsFilterScope?.value || "all";
      const sortBy = runsSortBy?.value || "newest";
      const q = String(runsSearch?.value || "")
        .trim()
        .toLowerCase();

      let list = cachedRuns.filter((r) => {
        if (scope === "primary" && r.role !== "Primary Harness") return false;
        if (scope === "subagent" && r.role === "Primary Harness") return false;
        if (scope === "succeeded" && r.status !== "Succeeded") return false;
        if (scope === "failed" && r.status !== "Failed") return false;
        if (
          q &&
          !String(r.task || "")
            .toLowerCase()
            .includes(q) &&
          !String(r.agent || "")
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      });

      if (sortBy === "cost") {
        list = list.slice().sort((a, b) => (b.costUsd || 0) - (a.costUsd || 0));
      } else if (sortBy === "tokens") {
        list = list.slice().sort((a, b) => (b.tokens || 0) - (a.tokens || 0));
      } else if (sortBy === "duration") {
        list = list
          .slice()
          .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
      }

      runsTableBody.innerHTML = "";
      if (!list.length) {
        runsTableBody.innerHTML =
          '<tr><td colspan="6" style="color:#71717a;font-family:Consolas,monospace;text-align:center">No runs match the current filter.</td></tr>';
        return;
      }
      for (const r of list) {
        const tr = document.createElement("tr");
        const dur = r.durationMs
          ? `${(r.durationMs / 1000).toFixed(1)}s`
          : "running";
        const tok = r.tokens ? `${r.tokens} tok` : "—";
        const runCost = Number(r.costUsd || 0);
        const pct =
          cachedSessionCost > 0
            ? `${Math.round((runCost / cachedSessionCost) * 100)}% of session`
            : "0% of session";
        const filesStr =
          (r.files || []).length > 0
            ? `${r.files.length} file(s): ${r.files.slice(0, 2).join(", ")}`
            : (r.tools || []).slice(0, 3).join(", ") || "—";
        tr.innerHTML = `
          <td><strong style="color:#ffffff">${escapeHtml(r.agent)}</strong><div style="font-family:Consolas,monospace;font-size:10px;color:#71717a">${escapeHtml(r.role)}</div></td>
          <td><span class="status-badge ${r.status === "Failed" ? "failed" : ""}">${escapeHtml(r.status)}</span></td>
          <td style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(r.task)}">${escapeHtml(r.task)}</td>
          <td style="font-family:Consolas,monospace;font-size:11px;color:#a1a1aa">${escapeHtml(filesStr)}</td>
          <td style="font-family:Consolas,monospace;font-size:11px"><strong style="color:#ffffff">${formatUsd(runCost)}</strong> <span style="color:#71717a">(${pct})</span><div style="font-size:10px;color:#71717a">${tok} · ${dur}</div></td>
          <td><button class="btn sm rerun-btn">Re-run</button></td>
        `;
        tr.querySelector(".rerun-btn").onclick = () => {
          switchView("harness");
          promptInput.value = r.task;
          submitPrompt();
        };
        runsTableBody.appendChild(tr);
      }
    }

    runsFilterScope?.addEventListener("change", renderRunsTable);
    runsSortBy?.addEventListener("change", renderRunsTable);
    runsSearch?.addEventListener("input", renderRunsTable);

    function renderMemoryList() {
      if (!memoryRecordsList) return;
      const q = String(memorySearch?.value || "")
        .trim()
        .toLowerCase();
      const recs = cachedMemoryRecords
        .filter(
          (r) =>
            !q ||
            String(r.text || "")
              .toLowerCase()
              .includes(q) ||
            String(r.role || "")
              .toLowerCase()
              .includes(q),
        )
        .slice(0, 25);
      memoryRecordsList.innerHTML = "";
      if (!recs.length) {
        memoryRecordsList.innerHTML =
          '<div style="font-family:Consolas,monospace;font-size:11.5px;color:#71717a">No matching memory records.</div>';
        return;
      }
      for (const r of recs) {
        const row = document.createElement("div");
        row.className = "ev-item";
        row.style.display = "flex";
        row.style.justifyContent = "space-between";
        row.style.gap = "12px";
        row.style.cursor = "pointer";
        const t = new Date(r.ts).toLocaleTimeString();
        row.innerHTML = `<div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="color:#71717a;margin-right:10px">${t}</span><strong style="color:#ffffff">${escapeHtml(r.role)}</strong> · ${escapeHtml(r.text)}</div><span style="color:#71717a;flex-shrink:0">${escapeHtml(r.kind)}</span>`;
        row.onclick = () => {
          const matchIdx = memNodes.findIndex(
            (n) => !n.hub && n.fullText === String(r.text || ""),
          );
          if (matchIdx >= 0) selectMemoryNode(matchIdx);
        };
        memoryRecordsList.appendChild(row);
      }
    }
    memorySearch?.addEventListener("input", renderMemoryList);

    async function refreshDashboardView() {
      const dash = await root.mission?.getDashboardState?.();
      if (!dash) return;

      cachedRuns = dash.agentRuns || [];
      const succeeded = cachedRuns.filter(
        (r) => r.status === "Succeeded",
      ).length;
      const runningNow = cachedRuns.filter(
        (r) => r.status === "Running",
      ).length;
      const elTR = document.getElementById("kpi-total-runs");
      if (elTR) elTR.textContent = String(cachedRuns.length);
      const elRS = document.getElementById("kpi-run-sub");
      if (elRS)
        elRS.textContent = `${succeeded} succeeded · ${runningNow} running`;

      const u = dash.config?.usage || {};
      const tokNum = Number(u.totalTokens || 0);
      cachedSessionCost = Number(u.costUsd || 0);
      const lastRun = cachedRuns[0] || null;
      const elSingle = document.getElementById("kpi-single-cost");
      if (elSingle) elSingle.textContent = formatUsd(lastRun?.costUsd || 0);
      const elSingleSub = document.getElementById("kpi-single-sub");
      if (elSingleSub) {
        elSingleSub.textContent = lastRun
          ? `${lastRun.tokens || 0} tok · ${lastRun.agent}`
          : "No runs executed yet";
      }
      const elSCost = document.getElementById("kpi-session-cost");
      if (elSCost) elSCost.textContent = formatUsd(cachedSessionCost);
      const elSTSub = document.getElementById("kpi-session-tokens-sub");
      if (elSTSub) {
        const tokLabel =
          tokNum >= 1000 ? `${(tokNum / 1000).toFixed(1)}k` : String(tokNum);
        elSTSub.textContent = `${tokLabel} total tokens across session`;
      }
      const elCP = document.getElementById("kpi-checkpoints");
      if (elCP) elCP.textContent = String(dash.config?.checkpoints || 0);
      renderRunsTable();

      const mem = dash.memory || {};
      cachedMemoryRecords = mem.recentRecords || [];
      cachedSkills = dash.config?.skills || [];
      const elMemEn = document.getElementById("kpi-mem-enabled");
      if (elMemEn) elMemEn.textContent = mem.enabled ? "Enabled" : "Disabled";
      const elMemRec = document.getElementById("kpi-mem-records");
      if (elMemRec) elMemRec.textContent = String(mem.totalRecords || 0);
      const elMemSz = document.getElementById("kpi-mem-size");
      if (elMemSz) elMemSz.textContent = `${mem.sizeKb || 0} KB`;
      drawMemoryGraph(cachedMemoryRecords);
      renderMemoryList();

      const elMcpUrl = document.getElementById("ship-mcp-url");
      if (elMcpUrl && dash.mcpEndpoint) elMcpUrl.textContent = dash.mcpEndpoint;
      if (dash.projectStack && pkgStackBadge) {
        const detected = dash.projectStack.detected || [];
        pkgStackBadge.textContent = detected.length
          ? `Detected: ${detected.join(" + ")}`
          : "No manifest detected (default: npm)";
        if (!userPickedPkgManager && dash.projectStack.defaultManager) {
          pkgManagerSel.value = dash.projectStack.defaultManager;
        }
      }

      cachedTools = dash.tools || [];
      const elTC = document.getElementById("kpi-tools-count");
      if (elTC) elTC.textContent = String(cachedTools.length);
      const elGC = document.getElementById("kpi-gated-count");
      if (elGC) elGC.textContent = String(dash.policyGatedCount || 0);
      const polHist = dash.policyHistory || [];
      const elPI = document.getElementById("kpi-policy-intercepts");
      if (elPI) elPI.textContent = String(polHist.length);
      const ver = dash.verification || {};
      const elVS = document.getElementById("kpi-verify-stat");
      if (elVS) elVS.textContent = `${ver.passed || 0} ✓`;
      const elVSub = document.getElementById("kpi-verify-sub");
      if (elVSub)
        elVSub.textContent = `${ver.failed || 0} syntax catches · ${ver.autoRepaired || 0} auto-repaired`;
      renderToolsCatalog(toolsSearch?.value || "");

      if (verifyHistoryList) {
        const vList = ver.recent || [];
        if (!vList.length) {
          verifyHistoryList.innerHTML =
            '<div style="font-family:Consolas,monospace;font-size:11.5px;color:#71717a">No file verifications recorded yet. Every JS/JSON/HTML/CSS edit is verified automatically at 0 tokens.</div>';
        } else {
          verifyHistoryList.innerHTML = vList
            .map((v) => {
              const t = new Date(v.ts).toLocaleTimeString();
              return `<div class="ev-item" style="display:flex;justify-content:space-between;gap:12px">
                <div style="min-width:0"><strong style="color:#ffffff">${escapeHtml(v.file)}</strong> <span style="color:#71717a">(${escapeHtml(v.engine)} · ${v.durationMs}ms · ${t})</span><div style="color:${v.ok ? "#a1a1aa" : "#fda4af"};margin-top:3px">${escapeHtml(v.message)}</div></div>
                <span class="pill-tag ${v.ok ? "" : "warn"}" style="align-self:center;flex-shrink:0">${v.ok ? "PASS" : `ERR L${v.line || "?"}`}</span>
              </div>`;
            })
            .join("");
        }
      }

      if (auditChainBadge && dash.auditChain) {
        const intact = dash.auditChain.intact !== false;
        const cnt = Number(dash.auditChain.count || 0);
        auditChainBadge.textContent = intact
          ? `SHA-256 Chain: Verified ✓ (${cnt})`
          : `SHA-256 Chain: TAMPERED @ #${dash.auditChain.brokenAt ?? "?"}`;
        auditChainBadge.classList.toggle("warn", !intact);
      }

      if (policyHistoryList) {
        if (!polHist.length) {
          policyHistoryList.innerHTML =
            '<div style="font-family:Consolas,monospace;font-size:11.5px;color:#71717a">No destructive actions intercepted yet. Policy Gate is armed and standing by.</div>';
        } else {
          policyHistoryList.innerHTML = polHist
            .map((p) => {
              const t = new Date(p.ts).toLocaleTimeString();
              return `<div class="ev-item" style="display:flex;justify-content:space-between;gap:12px">
                <div><strong style="color:#ffffff">${escapeHtml(p.label)}</strong> <span style="color:#71717a">(${escapeHtml(p.agent)} · ${t})</span><div style="color:#a1a1aa;margin-top:3px">${escapeHtml(p.detail)}</div></div>
                <span class="pill-tag ${p.decision === "blocked" ? "warn" : ""}" style="align-self:center">${escapeHtml(p.decision.toUpperCase())}</span>
              </div>`;
            })
            .join("");
        }
      }
    }

    document.getElementById("btn-clear-memory").onclick = async () => {
      chatStream.innerHTML = "";
      cachedMemoryRecords = [];
      drawMemoryGraph([]);
      renderMemoryList();
      await root.mission?.harnessReset();
      showToast("Workspace memory cleared");
      refreshDashboardView();
    };

    btnExportDiag?.addEventListener("click", async () => {
      const diag = await root.mission?.getDiagnostics?.();
      if (!diag) {
        showToast("Diagnostics unavailable", true);
        return;
      }
      const text = JSON.stringify(diag, null, 2);
      if (diagOutput) {
        diagOutput.textContent = text;
        diagOutput.style.display = "block";
      }
      try {
        await navigator.clipboard?.writeText(text);
        showToast("Diagnostics bundle exported & copied to clipboard ✓");
      } catch {
        showToast("Diagnostics bundle generated below ✓");
      }
    });

    function renderUpdaterState(st) {
      if (!st) return;
      if (updaterStatusPill) {
        const badgeMap = {
          idle: `v${st.currentVersion}`,
          "dev-mode": `v${st.currentVersion} · Dev`,
          checking: "Checking...",
          available: `v${st.availableVersion} Available`,
          "up-to-date": `v${st.currentVersion} · Latest ✓`,
          downloading: `Downloading ${st.progressPct || 0}%`,
          downloaded: `v${st.availableVersion} Ready ✓`,
          error: "Update Error",
        };
        updaterStatusPill.textContent =
          badgeMap[st.status] || `v${st.currentVersion || "1.0.0"}`;
        updaterStatusPill.classList.toggle("warn", st.status === "error");
      }
      if (updaterDetail && st.detail) updaterDetail.textContent = st.detail;
      if (btnDownloadUpdate) {
        btnDownloadUpdate.style.display =
          st.status === "available" ? "inline-flex" : "none";
      }
      if (btnInstallUpdate) {
        btnInstallUpdate.style.display =
          st.status === "downloaded" ? "inline-flex" : "none";
      }
    }

    root.mission?.onUpdaterStatus?.(renderUpdaterState);
    root.mission?.updaterState?.().then(renderUpdaterState);

    btnCheckUpdates?.addEventListener("click", async () => {
      const st = await root.mission?.updaterCheck?.();
      renderUpdaterState(st);
      if (st?.status === "dev-mode") {
        showToast("Auto-updates run in installed ARKHIM Setup builds");
      } else if (st?.status === "error") {
        showToast(st.detail || "Update check failed", true);
      } else {
        showToast("Checked GitHub Releases ✓");
      }
    });
    btnDownloadUpdate?.addEventListener("click", async () => {
      const st = await root.mission?.updaterDownload?.();
      renderUpdaterState(st);
    });
    btnInstallUpdate?.addEventListener("click", () => {
      root.mission?.updaterInstall?.();
    });

    btnCheckDocker?.addEventListener("click", async () => {
      if (dockerStatusPill) dockerStatusPill.textContent = "Checking Docker...";
      const st = await root.mission?.checkDocker?.();
      if (dockerStatusPill) {
        dockerStatusPill.textContent = st?.available
          ? `Docker ${st.version} Ready ✓`
          : "Docker Offline";
        dockerStatusPill.classList.toggle("warn", !st?.available);
      }
      showToast(
        st?.available
          ? `Docker Engine ${st.version} ready for sandboxing ✓`
          : st?.detail || "Docker daemon not running",
        !st?.available,
      );
    });

    async function refreshGitStatus() {
      const st = await root.mission?.gitStatus();
      if (!st?.ok) return;
      if (!st.isRepo) {
        gitBranchPill.textContent = "Not initialized";
        gitBranchPill.classList.add("warn");
        gitStatusExplain.textContent =
          "This folder is not a Git repository yet. Click below to initialize Git on branch 'main' so you can commit and push to GitHub.";
        gitInitRow.style.display = "block";
        gitRemotePill.textContent = "Not linked";
        gitRemotePill.classList.add("warn");
        gitChangesPill.textContent = "0 files";
        gitChangesList.innerHTML =
          '<div style="font-size:12px;color:#71717a;padding:6px">Initialize Git in Step 1 to see changed files here.</div>';
        gitRemoteInput.value = "";
        btnGitCommit.disabled = true;
        btnGitPush.disabled = true;
        return;
      }

      gitInitRow.style.display = "none";
      gitBranchPill.textContent = `Branch: ${st.branch}`;
      gitBranchPill.classList.remove("warn");
      gitStatusExplain.textContent =
        st.changes.length > 0
          ? `Git is tracking this workspace on '${st.branch}'. You have ${st.changes.length} uncommitted file(s) ready to commit.`
          : `Git is active on '${st.branch}' and your working tree is completely clean.`;

      const shipUser = document.getElementById("ship-git-user");
      const shipEmail = document.getElementById("ship-git-email");
      const shipRem = document.getElementById("ship-remote-status");
      const gitUserInput = document.getElementById("git-user-name");
      const gitEmailInput = document.getElementById("git-user-email");
      if (shipUser) shipUser.textContent = st.gitUser || "Not configured";
      if (shipEmail)
        shipEmail.textContent = st.gitEmail || "Set your GitHub email below";
      if (gitUserInput && !gitUserInput.value && st.gitUser)
        gitUserInput.value = st.gitUser;
      if (gitEmailInput && !gitEmailInput.value && st.gitEmail)
        gitEmailInput.value = st.gitEmail;

      gitRemoteInput.value = st.remote || "";
      if (st.remote) {
        gitRemotePill.textContent = "GitHub linked ✓";
        gitRemotePill.classList.remove("warn");
        if (shipRem) shipRem.textContent = "Connected ✓";
      } else {
        gitRemotePill.textContent = "Not linked";
        gitRemotePill.classList.add("warn");
        if (shipRem) shipRem.textContent = "Not linked";
      }

      gitChangesPill.textContent = `${st.changes.length} file${st.changes.length === 1 ? "" : "s"}`;
      gitChangesList.innerHTML = st.changes.length
        ? st.changes
            .slice(0, 25)
            .map(
              (c) =>
                `<div class="recent-item" style="cursor:default;display:flex;justify-content:space-between;gap:10px"><span>${escapeHtml(c.file)}</span><span style="color:#a1a1aa;flex-shrink:0">${escapeHtml(humanGitStatus(c.status))}</span></div>`,
            )
            .join("")
        : '<div style="font-size:12px;color:#d4d4d8;padding:6px">Working tree clean — nothing pending to commit.</div>';

      btnGitCommit.disabled = st.changes.length === 0;
      btnGitPush.disabled = !st.remote;
    }

    document.getElementById("btn-git-refresh").onclick = () => {
      refreshGitStatus();
      showToast("Git status refreshed");
    };
    document.getElementById("btn-git-init").onclick = async () => {
      await root.mission?.gitInit();
      gitOutput.textContent = "Initialized Git repository on branch 'main'.";
      showToast("Git repository initialized");
      refreshGitStatus();
    };
    document.getElementById("btn-git-save-identity").onclick = async () => {
      const name = document.getElementById("git-user-name").value.trim();
      const email = document.getElementById("git-user-email").value.trim();
      const r = await root.mission?.gitSetIdentity({ name, email });
      gitOutput.textContent = r?.ok
        ? `Git account updated to ${name} <${email}>.`
        : r?.detail || r?.error || "Failed to update Git account";
      showToast(
        r?.ok
          ? `Git account saved: ${name}`
          : r?.detail || "Invalid name/email",
        !r?.ok,
      );
      refreshGitStatus();
    };
    document.getElementById("btn-git-unlink").onclick = async () => {
      await root.mission?.gitDisconnectRemote();
      gitRemoteInput.value = "";
      gitOutput.textContent =
        "Previous GitHub remote removed. Paste your own GitHub repo URL and click Link Repo.";
      showToast("GitHub remote reset ✓");
      refreshGitStatus();
    };
    document.getElementById("btn-git-remote").onclick = async () => {
      const url = gitRemoteInput.value.trim();
      if (!url) {
        showToast("Paste a GitHub HTTPS or SSH URL first", true);
        return;
      }
      const r = await root.mission?.gitSetRemote(url);
      gitOutput.textContent = r?.ok
        ? "GitHub remote saved successfully."
        : r?.detail || r?.error || "Failed to link remote URL";
      showToast(r?.ok ? "GitHub repo linked" : "Invalid GitHub URL", !r?.ok);
      refreshGitStatus();
    };
    document.getElementById("btn-git-commit").onclick = async () => {
      const msg =
        gitCommitMsg.value.trim() || "Update workspace via ARKHIM Dive";
      const r = await root.mission?.gitCommit(msg);
      gitOutput.textContent = r?.ok
        ? r.output || "Committed all changes!"
        : r?.error || "Commit failed";
      if (r?.ok) {
        gitCommitMsg.value = "";
        showToast("Changes committed ✓");
      } else {
        showToast("Commit failed", true);
      }
      refreshGitStatus();
    };
    document.getElementById("btn-git-push").onclick = async () => {
      gitOutput.textContent = "Pushing commits to GitHub...";
      const r = await root.mission?.gitPush();
      gitOutput.textContent = r?.ok
        ? r.output || "Pushed to GitHub ✓"
        : r?.error || "Push failed (check GitHub login / branch)";
      showToast(r?.ok ? "Pushed to GitHub ✓" : "Push failed", !r?.ok);
    };

    pkgManagerSel?.addEventListener("change", () => {
      userPickedPkgManager = true;
    });

    async function runPackageInstall(manager, pkg) {
      const clean = String(pkg || "").trim();
      if (!clean) return;
      pkgOutput.textContent = `Running ${manager} install ${clean}...\nPlease wait...`;
      showToast(`Installing ${clean} (${manager})...`);
      const r = await root.mission?.installPackage({ manager, pkg: clean });
      pkgOutput.textContent = r?.ok
        ? `Successfully installed ${clean} via ${manager} ✓\n\n${r.stdout || ""}`
        : `Install failed (${r?.code || r?.error}):\n${r?.stderr || r?.detail || ""}`;
      showToast(
        r?.ok ? `Installed ${clean} ✓` : `Failed to install ${clean}`,
        !r?.ok,
      );
      if (r?.ok) pkgNameInput.value = "";
    }

    document.getElementById("btn-pkg-install").onclick = () =>
      runPackageInstall(pkgManagerSel.value, pkgNameInput.value);
    pkgNameInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter")
        runPackageInstall(pkgManagerSel.value, pkgNameInput.value);
    });
    document.querySelectorAll(".quick-chip[data-pkg]").forEach((chip) => {
      chip.onclick = () => {
        const pkg = chip.getAttribute("data-pkg");
        const mgr = chip.getAttribute("data-mgr") || pkgManagerSel.value;
        pkgManagerSel.value = mgr;
        runPackageInstall(mgr, pkg);
      };
    });

    document.getElementById("btn-detect-local").onclick = async () => {
      const url = localBaseUrlInput.value.trim();
      await root.mission?.harnessConfig({ localBaseUrl: url });
      showToast("Scanning Ollama, LM Studio & local endpoints...");
      const res = root.mission?.detectLocalRuntimes
        ? await root.mission.detectLocalRuntimes(url)
        : null;
      localModelsList.innerHTML = "";
      if (!res?.ok) {
        localModelsList.innerHTML =
          '<div style="font-size:11px;color:#fda4af;padding:4px">Local scan failed.</div>';
        return;
      }
      const online = (res.endpoints || []).filter((e) => e.online);
      if (!res.models?.length) {
        const summary = (res.endpoints || [])
          .map((e) => `${e.name}: ${e.online ? "0 models" : "offline"}`)
          .join(" · ");
        localModelsList.innerHTML = `<div style="font-size:11px;color:#fda4af;padding:6px">No running local models found (${escapeHtml(summary)}). Start Ollama or LM Studio and click Scan Local.</div>`;
        showToast("No local runtimes online", true);
        return;
      }
      showToast(
        `Found ${res.models.length} model(s) across ${online.map((e) => e.name).join(", ")}`,
      );
      for (const item of res.models.slice(0, 16)) {
        const b = document.createElement("button");
        b.className = "recent-item";
        b.style.justifyContent = "space-between";
        b.innerHTML = `<span>${escapeHtml(item.model)}</span><span style="color:#71717a">${escapeHtml(item.runtime)}</span>`;
        b.onclick = () => {
          localBaseUrlInput.value = item.baseUrl;
          modelInput.value = item.model;
          root.mission
            ?.harnessConfig({
              backend: "local",
              localBaseUrl: item.baseUrl,
              model: item.model,
            })
            .then((cfg) => {
              applyHarness(cfg);
              showToast(`Active local model: ${item.model} (${item.runtime})`);
            });
        };
        localModelsList.appendChild(b);
      }
    };

    localBaseUrlInput.onchange = () =>
      root.mission
        ?.harnessConfig({ localBaseUrl: localBaseUrlInput.value })
        .then(() => showToast("Local Base URL saved"));

    document.getElementById("btn-install-skill").onclick = async () => {
      const name = document.getElementById("skill-new-name").value.trim();
      const content = document.getElementById("skill-new-content").value.trim();
      if (!name || !content) {
        showToast("Enter both a skill name and instructions", true);
        return;
      }
      const res = await root.mission?.installSkill({ name, content });
      if (res?.ok && res.config) {
        document.getElementById("skill-new-name").value = "";
        document.getElementById("skill-new-content").value = "";
        applyHarness(res.config);
        showToast(`Skill installed & enabled: ${name}`);
      }
    };

    return {
      refreshDashboardView,
      refreshGitStatus,
      drawMemoryGraph,
      renderToolsCatalog,
      renderRunsTable,
      renderMemoryList,
    };
  }

  root.createDashboardController = createDashboardController;
})(typeof window !== "undefined" ? window : globalThis);
