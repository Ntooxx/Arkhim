// ARKHIM P0 Workbench UI Module
// Adds 4 zero-bloat P0 IDE capabilities directly into the ARKHIM shell:
// 1) Integrated Interactive Terminal Drawer (Ctrl+`)
// 2) Interactive Agent Diff Review Modal (Accept / Reject per file or all)
// 3) Command Palette (Ctrl+K / Ctrl+P) + Global Search & Replace (Ctrl+Shift+F)
// 4) Real Git Branching, Pull, Selective Staging & Commit History inside Ship & Packages
(() => {
  "use strict";
  if (typeof window === "undefined" || !window.mission) return;

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const stripAnsi = (s) =>
    String(s ?? "").replace(/\x1B\[[0-9;]*[A-Za-z]/g, "");

  // Inject crisp monochrome P0 styles
  const style = document.createElement("style");
  style.textContent = `
    .p0-bar-btns { display:flex; align-items:center; gap:6px; margin-left:6px; }
    .p0-pill-badge { background:#ffffff; color:#000000; border-radius:999px; padding:1px 6px; font-size:10px; font-weight:700; margin-left:4px; }
    .p0-term-drawer {
      position:fixed; left:0; right:0; bottom:0; height:290px; z-index:95;
      background:#050507; border-top:1px solid rgba(255,255,255,0.22);
      display:none; flex-direction:column; font-family:var(--mono);
      box-shadow:0 -18px 50px rgba(0,0,0,0.88);
    }
    .p0-term-drawer.open { display:flex; }
    .p0-term-head {
      display:flex; align-items:center; justify-content:space-between; gap:8px;
      padding:7px 14px; background:#0a0a0d; border-bottom:1px solid rgba(255,255,255,0.1);
    }
    .p0-term-tabs { display:flex; align-items:center; gap:6px; }
    .p0-term-tab {
      padding:4px 10px; border-radius:4px; border:1px solid rgba(255,255,255,0.14);
      background:transparent; color:#a1a1aa; font-family:var(--mono); font-size:11px; cursor:pointer;
    }
    .p0-term-tab.active { background:#ffffff; color:#000000; border-color:#ffffff; font-weight:700; }
    .p0-term-out {
      flex:1; overflow-y:auto; padding:10px 14px; margin:0;
      font-size:12px; line-height:1.48; color:#e4e4e7; white-space:pre-wrap; word-break:break-word;
      user-select:text;
    }
    .p0-term-input-row {
      display:flex; align-items:center; gap:8px; padding:8px 14px;
      border-top:1px solid rgba(255,255,255,0.1); background:#08080b;
    }
    .p0-term-input {
      flex:1; background:transparent; border:0; outline:none; color:#ffffff;
      font-family:var(--mono); font-size:12.5px;
    }
    .p0-modal-bg {
      position:fixed; inset:0; z-index:140; background:rgba(0,0,0,0.78);
      backdrop-filter:blur(8px); display:none; align-items:flex-start; justify-content:center;
      padding-top:8vh;
    }
    .p0-modal-bg.open { display:flex; }
    .p0-modal {
      width:min(760px, 92vw); max-height:78vh; background:#09090c;
      border:1px solid rgba(255,255,255,0.24); border-radius:10px;
      display:flex; flex-direction:column; overflow:hidden;
      box-shadow:0 30px 90px rgba(0,0,0,0.95);
    }
    .p0-modal-head {
      padding:12px 16px; border-bottom:1px solid rgba(255,255,255,0.1);
      display:flex; align-items:center; justify-content:space-between; gap:10px;
    }
    .p0-modal-body { flex:1; overflow-y:auto; padding:12px 16px; }
    .p0-list-item {
      display:flex; align-items:center; justify-content:space-between; gap:10px;
      padding:8px 10px; border-radius:6px; cursor:pointer; font-size:12.5px;
      color:#e4e4e7; border:1px solid transparent;
    }
    .p0-list-item:hover, .p0-list-item.active {
      background:rgba(255,255,255,0.09); border-color:rgba(255,255,255,0.2); color:#ffffff;
    }
    .p0-diff-card {
      border:1px solid rgba(255,255,255,0.14); border-radius:8px; margin-bottom:12px;
      background:#060608; overflow:hidden;
    }
    .p0-diff-head {
      display:flex; justify-content:space-between; align-items:center; gap:8px;
      padding:8px 12px; background:#0d0d12; border-bottom:1px solid rgba(255,255,255,0.1);
      font-family:var(--mono); font-size:12px;
    }
    .p0-diff-code {
      margin:0; padding:8px 12px; max-height:240px; overflow:auto;
      font-family:var(--mono); font-size:11.5px; line-height:1.45; user-select:text;
    }
    .p0-diff-add { background:rgba(52,211,153,0.12); color:#a7f3d0; display:block; }
    .p0-diff-del { background:rgba(244,63,94,0.14); color:#fda4af; display:block; }
    .p0-diff-ctx { color:#71717a; display:block; }
    .p0-git-pro {
      margin-top:14px; padding:14px; border-radius:10px; background:#08080b;
      border:1px solid rgba(255,255,255,0.12); display:flex; flex-direction:column; gap:12px;
    }
  `;
  document.head.appendChild(style);

  // ================= 1. TOPBAR QUICK BUTTONS =================
  const topLeft = document.querySelector(".top-left");
  let btnDiffs = null;
  if (topLeft) {
    const grp = document.createElement("div");
    grp.className = "p0-bar-btns";
    grp.innerHTML = `
      <button class="btn sm" id="p0-btn-palette" title="Command Palette (Ctrl+K / Ctrl+P)">Cmd+K</button>
      <button class="btn sm" id="p0-btn-search" title="Global Search & Replace (Ctrl+Shift+F)">Find</button>
      <button class="btn sm" id="p0-btn-term" title="Toggle Integrated Terminal (Ctrl+\`)">Terminal</button>
      <button class="btn sm" id="p0-btn-diffs" title="Review Pending Agent Diffs" style="display:none">
        Diffs <span class="p0-pill-badge" id="p0-diff-count">0</span>
      </button>
    `;
    topLeft.appendChild(grp);
    btnDiffs = document.getElementById("p0-btn-diffs");
  }

  // ================= 2. INTEGRATED INTERACTIVE TERMINAL (P0.1) =================
  const termDrawer = document.createElement("div");
  termDrawer.className = "p0-term-drawer";
  termDrawer.id = "p0-term-drawer";
  termDrawer.innerHTML = `
    <div class="p0-term-head">
      <div class="p0-term-tabs" id="p0-term-tabs"></div>
      <div style="display:flex;gap:6px">
        <button class="btn sm" id="p0-term-new">+ Shell</button>
        <button class="btn sm" id="p0-term-clear">Clear</button>
        <button class="btn sm" id="p0-term-kill">Kill</button>
        <button class="btn sm" id="p0-term-close">Close</button>
      </div>
    </div>
    <pre class="p0-term-out" id="p0-term-out"></pre>
    <div class="p0-term-input-row">
      <span style="color:#71717a">$</span>
      <input class="p0-term-input" id="p0-term-input" placeholder="Run command in workspace (Enter to execute, ↑/↓ history)..." />
    </div>
  `;
  document.body.appendChild(termDrawer);

  const termSessions = new Map(); // id -> { id, label, buffer, history, histIdx }
  let activeTermId = null;

  function renderTermTabs() {
    const host = document.getElementById("p0-term-tabs");
    if (!host) return;
    host.innerHTML = Array.from(termSessions.values())
      .map(
        (s) =>
          `<button class="p0-term-tab ${s.id === activeTermId ? "active" : ""}" data-tid="${esc(s.id)}">${esc(s.label)}</button>`,
      )
      .join("");
    host.querySelectorAll(".p0-term-tab").forEach((b) => {
      b.onclick = () => {
        activeTermId = b.dataset.tid;
        renderTermTabs();
        renderTermOut();
      };
    });
  }

  function renderTermOut() {
    const out = document.getElementById("p0-term-out");
    if (!out) return;
    const s = termSessions.get(activeTermId);
    out.textContent = s ? s.buffer : "";
    out.scrollTop = out.scrollHeight;
  }

  async function createTerminal() {
    const res = await window.mission.termCreate();
    if (!res?.ok) return;
    const idx = termSessions.size + 1;
    termSessions.set(res.id, {
      id: res.id,
      label: `${res.shell || "shell"} #${idx}`,
      buffer: `[ARKHIM Terminal · ${res.cwd}]\n`,
      history: [],
      histIdx: -1,
    });
    activeTermId = res.id;
    renderTermTabs();
    renderTermOut();
  }

  async function toggleTerminal(forceOpen) {
    const open =
      typeof forceOpen === "boolean"
        ? forceOpen
        : !termDrawer.classList.contains("open");
    termDrawer.classList.toggle("open", open);
    if (open) {
      if (!termSessions.size) await createTerminal();
      document.getElementById("p0-term-input")?.focus();
    }
  }

  window.mission.onTermData?.((d) => {
    const s = termSessions.get(d.id);
    if (!s) return;
    s.buffer += stripAnsi(d.text);
    if (s.buffer.length > 60000) s.buffer = s.buffer.slice(-45000);
    if (d.id === activeTermId) renderTermOut();
  });

  window.mission.onTermExit?.((d) => {
    const s = termSessions.get(d.id);
    if (s) {
      s.buffer += `\n[process exited with code ${d.code}]\n`;
      if (d.id === activeTermId) renderTermOut();
    }
  });

  document
    .getElementById("p0-btn-term")
    ?.addEventListener("click", () => toggleTerminal());
  document
    .getElementById("p0-term-close")
    ?.addEventListener("click", () => toggleTerminal(false));
  document
    .getElementById("p0-term-new")
    ?.addEventListener("click", () => createTerminal());
  document.getElementById("p0-term-clear")?.addEventListener("click", () => {
    const s = termSessions.get(activeTermId);
    if (s) {
      s.buffer = "";
      renderTermOut();
    }
  });
  document
    .getElementById("p0-term-kill")
    ?.addEventListener("click", async () => {
      if (!activeTermId) return;
      await window.mission.termKill(activeTermId);
      termSessions.delete(activeTermId);
      activeTermId = termSessions.keys().next().value || null;
      renderTermTabs();
      renderTermOut();
    });

  const termInput = document.getElementById("p0-term-input");
  termInput?.addEventListener("keydown", async (e) => {
    const s = termSessions.get(activeTermId);
    if (e.key === "Enter") {
      const cmd = termInput.value.trim();
      termInput.value = "";
      if (!cmd) return;
      if (!activeTermId) await createTerminal();
      const cur = termSessions.get(activeTermId);
      if (cur) {
        cur.history.push(cmd);
        cur.histIdx = cur.history.length;
        cur.buffer += `$ ${cmd}\n`;
        renderTermOut();
      }
      await window.mission.termWrite(activeTermId, cmd);
    } else if (e.key === "ArrowUp" && s && s.history.length) {
      e.preventDefault();
      s.histIdx = Math.max(0, s.histIdx - 1);
      termInput.value = s.history[s.histIdx] || "";
    } else if (e.key === "ArrowDown" && s && s.history.length) {
      e.preventDefault();
      s.histIdx = Math.min(s.history.length, s.histIdx + 1);
      termInput.value = s.history[s.histIdx] || "";
    }
  });

  // ================= 3. INTERACTIVE DIFF REVIEW MODAL (P0.2) =================
  const diffModal = document.createElement("div");
  diffModal.className = "p0-modal-bg";
  diffModal.id = "p0-diff-modal";
  diffModal.innerHTML = `
    <div class="p0-modal">
      <div class="p0-modal-head">
        <strong style="font-size:13.5px">Pending Agent Diffs (Review &amp; Accept / Reject)</strong>
        <div style="display:flex;gap:6px">
          <button class="btn primary sm" id="p0-accept-all">Accept All</button>
          <button class="btn sm" id="p0-reject-all">Reject All</button>
          <button class="btn sm" id="p0-diff-close">Close</button>
        </div>
      </div>
      <div class="p0-modal-body" id="p0-diff-list"></div>
    </div>
  `;
  document.body.appendChild(diffModal);

  let cachedDiffs = [];

  function updateDiffBadge(list) {
    cachedDiffs = Array.isArray(list) ? list : [];
    const cnt = document.getElementById("p0-diff-count");
    if (cnt) cnt.textContent = String(cachedDiffs.length);
    if (btnDiffs) {
      btnDiffs.style.display = cachedDiffs.length > 0 ? "inline-flex" : "none";
    }
    if (diffModal.classList.contains("open")) renderDiffList();
  }

  function renderDiffList() {
    const host = document.getElementById("p0-diff-list");
    if (!host) return;
    if (!cachedDiffs.length) {
      host.innerHTML =
        '<div style="color:#71717a;font-size:13px;padding:18px 0">No pending agent changes to review.</div>';
      return;
    }
    host.innerHTML = cachedDiffs
      .map(
        (d) => `
      <div class="p0-diff-card">
        <div class="p0-diff-head">
          <span>${esc(d.file)} <span style="color:#34d399">+${d.added}</span> <span style="color:#f43f5e">-${d.removed}</span></span>
          <div style="display:flex;gap:6px">
            <button class="btn primary sm" data-accept="${esc(d.file)}">Accept</button>
            <button class="btn sm" data-reject="${esc(d.file)}">Reject</button>
          </div>
        </div>
        <pre class="p0-diff-code">${
          (d.lines || [])
            .filter((l) => l.type !== "ctx")
            .slice(0, 120)
            .map(
              (l) =>
                `<span class="p0-diff-${l.type}">${l.type === "add" ? "+" : "-"} ${l.line}: ${esc(l.text)}</span>`,
            )
            .join("") ||
          '<span class="p0-diff-ctx">(no visible line diff)</span>'
        }</pre>
      </div>`,
      )
      .join("");

    host.querySelectorAll("[data-accept]").forEach((b) => {
      b.onclick = async () => {
        await window.mission.acceptDiff(b.dataset.accept);
      };
    });
    host.querySelectorAll("[data-reject]").forEach((b) => {
      b.onclick = async () => {
        await window.mission.rejectDiff(b.dataset.reject);
      };
    });
  }

  async function openDiffModal() {
    const res = await window.mission.getPendingDiffs();
    if (res?.ok) updateDiffBadge(res.diffs);
    diffModal.classList.add("open");
    renderDiffList();
  }

  window.mission.onPendingDiffs?.(updateDiffBadge);
  btnDiffs?.addEventListener("click", openDiffModal);
  document
    .getElementById("p0-diff-close")
    ?.addEventListener("click", () => diffModal.classList.remove("open"));
  document
    .getElementById("p0-accept-all")
    ?.addEventListener("click", () => window.mission.acceptAllDiffs());
  document
    .getElementById("p0-reject-all")
    ?.addEventListener("click", () => window.mission.rejectAllDiffs());

  // ================= 4. COMMAND PALETTE (Ctrl+K / Ctrl+P) (P0.3) =================
  const palModal = document.createElement("div");
  palModal.className = "p0-modal-bg";
  palModal.id = "p0-palette-modal";
  palModal.innerHTML = `
    <div class="p0-modal">
      <div class="p0-modal-head">
        <input class="field" id="p0-palette-input" style="width:100%" placeholder="Type a file name or command (Enter to open, Esc to close)..." />
      </div>
      <div class="p0-modal-body" id="p0-palette-list"></div>
    </div>
  `;
  document.body.appendChild(palModal);

  let palItems = [];
  let palIdx = 0;

  const COMMANDS = [
    {
      kind: "cmd",
      label: "Toggle Integrated Terminal (Ctrl+`)",
      run: () => toggleTerminal(),
    },
    {
      kind: "cmd",
      label: "Global Search & Replace (Ctrl+Shift+F)",
      run: () => openSearchModal(),
    },
    {
      kind: "cmd",
      label: "Review Pending Agent Diffs",
      run: () => openDiffModal(),
    },
    {
      kind: "cmd",
      label: "View: Harness (Spatial Map)",
      run: () =>
        document.querySelector('.nav-item[data-view="harness"]')?.click(),
    },
    {
      kind: "cmd",
      label: "View: Runs & Swarm",
      run: () => document.querySelector('.nav-item[data-view="runs"]')?.click(),
    },
    {
      kind: "cmd",
      label: "View: Memory & Skills",
      run: () =>
        document.querySelector('.nav-item[data-view="memory"]')?.click(),
    },
    {
      kind: "cmd",
      label: "View: Ship & Packages (Git)",
      run: () => document.querySelector('.nav-item[data-view="ship"]')?.click(),
    },
    {
      kind: "cmd",
      label: "View: Tools & Policy",
      run: () =>
        document.querySelector('.nav-item[data-view="tools"]')?.click(),
    },
    {
      kind: "cmd",
      label: "View: Runtime Settings",
      run: () =>
        document.querySelector('.nav-item[data-view="settings"]')?.click(),
    },
    {
      kind: "cmd",
      label: "Action: Rewind Last Checkpoint",
      run: () => document.getElementById("btn-rewind")?.click(),
    },
  ];

  async function openPalette() {
    palModal.classList.add("open");
    const inp = document.getElementById("p0-palette-input");
    if (inp) {
      inp.value = "";
      inp.focus();
    }
    const res = await window.mission.workspaceFiles();
    const files = (res?.files || []).map((f) => ({
      kind: "file",
      label: f,
      run: async () => {
        const read = await window.mission.readFile(f);
        if (read?.ok && typeof window.openFileInInspector === "function") {
          window.openFileInInspector(f, read.content);
        } else {
          document.getElementById("btn-mode-arch")?.click();
        }
      },
    }));
    palItems = [...COMMANDS, ...files];
    palIdx = 0;
    renderPalette("");
  }

  function renderPalette(q) {
    const host = document.getElementById("p0-palette-list");
    if (!host) return;
    const needle = q.trim().toLowerCase();
    const filtered = palItems
      .filter((it) => !needle || it.label.toLowerCase().includes(needle))
      .slice(0, 40);
    if (palIdx >= filtered.length) palIdx = 0;
    host.innerHTML = filtered
      .map(
        (it, i) => `
      <div class="p0-list-item ${i === palIdx ? "active" : ""}" data-pi="${i}">
        <span>${esc(it.label)}</span>
        <span style="font-family:var(--mono);font-size:10px;color:#71717a">${it.kind.toUpperCase()}</span>
      </div>`,
      )
      .join("");
    host.querySelectorAll(".p0-list-item").forEach((el) => {
      el.onclick = () => {
        const item = filtered[Number(el.dataset.pi)];
        palModal.classList.remove("open");
        item?.run?.();
      };
    });
    host._filtered = filtered;
  }

  const palInput = document.getElementById("p0-palette-input");
  palInput?.addEventListener("input", () => {
    palIdx = 0;
    renderPalette(palInput.value);
  });
  palInput?.addEventListener("keydown", (e) => {
    const host = document.getElementById("p0-palette-list");
    const list = host?._filtered || [];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      palIdx = Math.min(list.length - 1, palIdx + 1);
      renderPalette(palInput.value);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      palIdx = Math.max(0, palIdx - 1);
      renderPalette(palInput.value);
    } else if (e.key === "Enter" && list[palIdx]) {
      e.preventDefault();
      palModal.classList.remove("open");
      list[palIdx].run();
    }
  });
  document
    .getElementById("p0-btn-palette")
    ?.addEventListener("click", openPalette);

  // ================= 5. GLOBAL SEARCH & REPLACE (Ctrl+Shift+F) (P0.3) =================
  const searchModal = document.createElement("div");
  searchModal.className = "p0-modal-bg";
  searchModal.id = "p0-search-modal";
  searchModal.innerHTML = `
    <div class="p0-modal">
      <div class="p0-modal-head" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;gap:8px">
          <input class="field" id="p0-search-q" style="flex:1" placeholder="Search across workspace..." />
          <input class="field" id="p0-search-rep" style="flex:1" placeholder="Replace with (optional)..." />
          <button class="btn primary sm" id="p0-search-go">Search</button>
          <button class="btn sm" id="p0-search-replace">Replace All</button>
          <button class="btn sm" id="p0-search-close">Close</button>
        </div>
      </div>
      <div class="p0-modal-body" id="p0-search-results">
        <div style="color:#71717a;font-size:12.5px">Enter text and press Enter to search workspace files.</div>
      </div>
    </div>
  `;
  document.body.appendChild(searchModal);

  function openSearchModal() {
    searchModal.classList.add("open");
    document.getElementById("p0-search-q")?.focus();
  }

  async function runGlobalSearch(doReplace = false) {
    const q = document.getElementById("p0-search-q")?.value || "";
    const rep = document.getElementById("p0-search-rep")?.value ?? "";
    const host = document.getElementById("p0-search-results");
    if (!q.trim() || !host) return;
    const res = await window.mission.globalSearch({
      query: q,
      replaceWith: doReplace ? rep : null,
    });
    if (!res?.ok) {
      host.innerHTML = `<div style="color:#f43f5e;font-size:12.5px">${esc(res?.error || "Search failed")}</div>`;
      return;
    }
    const header = doReplace
      ? `<div style="color:#34d399;font-size:12px;margin-bottom:8px">Replaced ${res.totalReplaced} occurrence(s) across ${res.filesChanged} file(s).</div>`
      : `<div style="color:#a1a1aa;font-size:12px;margin-bottom:8px">${res.matches.length} match(es)${res.truncated ? " (truncated)" : ""}</div>`;
    host.innerHTML =
      header +
      res.matches
        .map(
          (m) => `
        <div class="p0-list-item">
          <span style="font-family:var(--mono);font-size:11.5px"><strong>${esc(m.file)}:${m.line}</strong> — ${esc(m.preview)}</span>
        </div>`,
        )
        .join("");
  }

  document
    .getElementById("p0-btn-search")
    ?.addEventListener("click", openSearchModal);
  document
    .getElementById("p0-search-close")
    ?.addEventListener("click", () => searchModal.classList.remove("open"));
  document
    .getElementById("p0-search-go")
    ?.addEventListener("click", () => runGlobalSearch(false));
  document
    .getElementById("p0-search-replace")
    ?.addEventListener("click", () => runGlobalSearch(true));
  document.getElementById("p0-search-q")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runGlobalSearch(false);
  });

  // ================= 6. REAL GIT BRANCH / PULL / SELECTIVE STAGE / HISTORY (P0.4) =================
  function mountGitProPanel() {
    const shipView = document.getElementById("view-ship");
    if (!shipView || document.getElementById("p0-git-pro")) return;
    const container =
      shipView.querySelector(".dash-scroll") ||
      shipView.querySelector(".dash-grid") ||
      shipView;
    const panel = document.createElement("div");
    panel.className = "p0-git-pro arkhim-card";
    panel.id = "p0-git-pro";
    panel.style.cssText =
      "margin-top:16px;margin-left:auto;width:min(760px,54%);max-width:100%;";
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <strong style="font-size:13.5px">Branches, Pull, Selective Staging &amp; History</strong>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <select id="p0-git-branch-sel" class="field" style="width:160px;padding:4px 8px"></select>
          <button class="btn sm" id="p0-git-checkout">Switch</button>
          <input id="p0-git-new-branch" class="field" style="width:140px;padding:4px 8px" placeholder="new-branch..." />
          <button class="btn sm" id="p0-git-create-branch">+ Branch</button>
          <button class="btn sm" id="p0-git-pull">Pull</button>
          <button class="btn sm" id="p0-git-refresh">Refresh</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div>
          <div style="font-size:11px;color:#71717a;margin-bottom:6px;font-family:var(--mono)">SELECTIVE FILE STAGING</div>
          <div id="p0-git-files" style="max-height:150px;overflow-y:auto;font-size:12px"></div>
          <div style="display:flex;gap:6px;margin-top:8px">
            <input id="p0-git-sel-msg" class="field" style="flex:1;padding:5px 8px" placeholder="Commit message for checked files..." />
            <button class="btn primary sm" id="p0-git-commit-sel">Commit Selected</button>
          </div>
        </div>
        <div>
          <div style="font-size:11px;color:#71717a;margin-bottom:6px;font-family:var(--mono)">RECENT COMMIT HISTORY</div>
          <div id="p0-git-log" style="max-height:185px;overflow-y:auto;font-family:var(--mono);font-size:11px;color:#d4d4d8"></div>
        </div>
      </div>
      <div id="p0-git-msg" style="font-family:var(--mono);font-size:11.5px;color:#a1a1aa"></div>
    `;
    container.appendChild(panel);

    async function refreshGitPro() {
      const [br, st, lg] = await Promise.all([
        window.mission.gitBranches(),
        window.mission.gitStatus(),
        window.mission.gitLog(12),
      ]);
      const sel = document.getElementById("p0-git-branch-sel");
      if (sel && br?.ok) {
        sel.innerHTML = (br.branches || [])
          .map(
            (b) =>
              `<option value="${esc(b)}" ${b === br.current ? "selected" : ""}>${esc(b)}</option>`,
          )
          .join("");
      }
      const filesEl = document.getElementById("p0-git-files");
      if (filesEl && st?.ok) {
        filesEl.innerHTML = (st.changes || []).length
          ? st.changes
              .map(
                (c) =>
                  `<label style="display:flex;align-items:center;gap:8px;padding:3px 0;cursor:pointer"><input type="checkbox" class="p0-stage-cb" value="${esc(c.file)}" checked /> <span style="font-family:var(--mono);color:#a1a1aa">${esc(c.status)}</span> <span>${esc(c.file)}</span></label>`,
              )
              .join("")
          : '<div style="color:#71717a">Working tree clean.</div>';
      }
      const logEl = document.getElementById("p0-git-log");
      if (logEl && lg?.ok) {
        logEl.innerHTML = (lg.commits || []).length
          ? lg.commits
              .map(
                (c) =>
                  `<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.06)"><strong>${esc(c.shortHash)}</strong> ${esc(c.subject)} <span style="color:#71717a">(${esc(c.relativeDate)})</span></div>`,
              )
              .join("")
          : '<div style="color:#71717a">No commits yet.</div>';
      }
    }

    const setMsg = (txt) => {
      const el = document.getElementById("p0-git-msg");
      if (el) el.textContent = txt;
    };

    document
      .getElementById("p0-git-refresh")
      ?.addEventListener("click", refreshGitPro);
    document
      .getElementById("p0-git-checkout")
      ?.addEventListener("click", async () => {
        const branch = document.getElementById("p0-git-branch-sel")?.value;
        const r = await window.mission.gitCheckout(branch, { create: false });
        setMsg(r?.ok ? `Switched to ${r.branch}` : `Error: ${r?.error}`);
        refreshGitPro();
      });
    document
      .getElementById("p0-git-create-branch")
      ?.addEventListener("click", async () => {
        const inp = document.getElementById("p0-git-new-branch");
        const branch = inp?.value?.trim();
        if (!branch) return;
        const r = await window.mission.gitCheckout(branch, { create: true });
        if (r?.ok && inp) inp.value = "";
        setMsg(
          r?.ok ? `Created & switched to ${r.branch}` : `Error: ${r?.error}`,
        );
        refreshGitPro();
      });
    document
      .getElementById("p0-git-pull")
      ?.addEventListener("click", async () => {
        setMsg("Pulling...");
        const r = await window.mission.gitPull();
        setMsg(r?.ok ? r.output : `Pull failed: ${r?.error}`);
        refreshGitPro();
      });
    document
      .getElementById("p0-git-commit-sel")
      ?.addEventListener("click", async () => {
        const files = Array.from(
          document.querySelectorAll(".p0-stage-cb:checked"),
        ).map((cb) => cb.value);
        const msg = document.getElementById("p0-git-sel-msg")?.value?.trim();
        const r = await window.mission.gitCommit(
          msg || "chore: selective commit",
          files,
        );
        setMsg(
          r?.ok
            ? `Committed ${files.length} file(s).`
            : `Commit failed: ${r?.error}`,
        );
        refreshGitPro();
      });

    document
      .querySelector('.nav-item[data-view="ship"]')
      ?.addEventListener("click", () => {
        setTimeout(refreshGitPro, 120);
      });
  }

  mountGitProPanel();

  // ================= 7. GLOBAL KEYBOARD SHORTCUTS =================
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "`") {
      e.preventDefault();
      toggleTerminal();
    } else if (
      mod &&
      !e.shiftKey &&
      (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "p")
    ) {
      e.preventDefault();
      openPalette();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openSearchModal();
    } else if (e.key === "Escape") {
      palModal.classList.remove("open");
      searchModal.classList.remove("open");
      diffModal.classList.remove("open");
    }
  });

  // Close modals on backdrop click
  [palModal, searchModal, diffModal].forEach((m) => {
    m.addEventListener("click", (e) => {
      if (e.target === m) m.classList.remove("open");
    });
  });

  // ================= 7. CHAT MODEL PICKER + PLANS & QUOTA MODAL =================
  function initChatModelAndPlans() {
    const sel = document.getElementById("chat-model-select");
    const modelInput = document.getElementById("model-input");
    const quotaPill = document.getElementById("chat-quota-pill");
    const modal = document.getElementById("plans-modal");
    const btnOpen = document.getElementById("btn-open-plans");
    const btnClose = document.getElementById("btn-close-plans");
    const ctxSel = document.getElementById("plans-ctx-select");
    if (!sel) return;

    const ensureOption = (val) => {
      if (!val) return;
      const exists = Array.from(sel.options).some((o) => o.value === val);
      if (!exists) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = `${val} (Custom)`;
        sel.appendChild(opt);
      }
      sel.value = val;
    };

    window.mission?.getConfig?.().then((cfg) => {
      if (cfg?.model) ensureOption(cfg.model);
    });

    sel.addEventListener("change", async () => {
      const m = sel.value;
      if (modelInput) modelInput.value = m;
      try {
        await window.mission?.setConfig?.({ model: m });
      } catch {}
    });

    modelInput?.addEventListener("change", () => {
      if (modelInput.value.trim()) ensureOption(modelInput.value.trim());
    });

    const savedCtx = localStorage.getItem("arkhim_ctx_limit") || "64000";
    if (ctxSel) {
      ctxSel.value = savedCtx;
      if (quotaPill) {
        quotaPill.textContent = `BYOK · ${Math.round(Number(savedCtx) / 1000)}k ctx`;
      }
      ctxSel.addEventListener("change", () => {
        localStorage.setItem("arkhim_ctx_limit", ctxSel.value);
        if (quotaPill) {
          quotaPill.textContent = `BYOK · ${Math.round(Number(ctxSel.value) / 1000)}k ctx`;
        }
      });
    }

    btnOpen?.addEventListener("click", () => {
      if (modal) modal.style.display = "flex";
    });
    btnClose?.addEventListener("click", () => {
      if (modal) modal.style.display = "none";
    });
    modal?.addEventListener("click", (e) => {
      if (e.target === modal) modal.style.display = "none";
    });
  }

  initChatModelAndPlans();
})();
