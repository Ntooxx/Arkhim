// ARKHIM Monochrome Inspector Drawer & Policy Gate Banner Controller
// Loaded before mission.js; exposes window.createInspectorController(deps).
(function initInspectorView(root) {
  function createInspectorController({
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
  }) {
    const ui = root.arkhimUi || {};
    const escapeHtml =
      ui.escapeHtml ||
      ((s) =>
        String(s ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;"));
    const formatDiffHtml = ui.formatDiffHtml || ((t) => escapeHtml(t));
    const explainGateReason = ui.explainGateReason || ((d) => String(d || ""));
    const renderCodeWithLineNumbers =
      ui.renderCodeWithLineNumbers || ((c) => escapeHtml(c));

    let activeGateNodeId = null;
    let activeCmEditor = null;

    function detectCodeMirrorMode(filePath) {
      const ext = String(filePath || "")
        .toLowerCase()
        .split(".")
        .pop();
      if (ext === "ts" || ext === "tsx")
        return { name: "javascript", typescript: true };
      if (ext === "json") return { name: "javascript", json: true };
      if (ext === "js" || ext === "mjs" || ext === "cjs" || ext === "jsx")
        return "javascript";
      if (ext === "html" || ext === "htm" || ext === "svg") return "htmlmixed";
      if (ext === "css" || ext === "scss") return "css";
      if (ext === "py") return "python";
      if (ext === "rs") return "rust";
      if (ext === "md" || ext === "markdown") return "markdown";
      return "javascript";
    }

    function showPolicyGateBanner(nodeId, label, detail) {
      activeGateNodeId = nodeId;
      policyBannerWhy.textContent = explainGateReason(detail);
      policyBannerCmd.textContent = detail || label || "Restricted action";
      policyBanner.classList.add("show");
    }

    function resolvePolicyGate(nodeId, decision) {
      if (!nodeId) return;
      const node = map.nodes.get(nodeId);
      if (node?.blockedGate) {
        node.blockedGate.resolved = decision;
        if (decision === "allowed") {
          node.status = "ok";
          node.lastColor = "#ffffff";
        }
      }
      if (map.policyAlert?.nodeId === nodeId) map.policyAlert.active = false;
      if (activeGateNodeId === nodeId) {
        activeGateNodeId = null;
        policyBanner.classList.remove("show");
      }
      root.mission?.resolveGate({ nodeId, decision });
      if (node && map.selectedNodeId === nodeId) openInspector(node);
    }

    document.getElementById("banner-gate-block").onclick = () =>
      resolvePolicyGate(activeGateNodeId, "blocked");
    document.getElementById("banner-gate-allow").onclick = () =>
      resolvePolicyGate(activeGateNodeId, "allowed");
    document.getElementById("btn-dismiss-gate-banner").onclick = () => {
      const node = activeGateNodeId ? map.nodes.get(activeGateNodeId) : null;
      if (node) openInspector(node);
    };

    function openSubCoreInspector(sc) {
      if (!sc) return;
      drawerTitle.textContent = sc.name;
      drawerSub.textContent = `${sc.core.toUpperCase()} SUB-CORE · ${sc.fileCount} files · ${sc.loc} LOC`;
      drawer.classList.add("open");

      let html = `
        <div style="padding:14px;border-radius:10px;background:#0a0a0d;border:1px solid rgba(255,255,255,0.14);display:flex;flex-direction:column;gap:10px">
          <div class="pop-title">Architecture Role (0-Token Analysis)</div>
          <div id="sc-summary" style="font-size:12.5px;line-height:1.55;color:#e4e4e7">${escapeHtml(sc.summary)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn primary sm" id="btn-scope-subcore">Scope Main Chat</button>
            <button class="btn sm" id="btn-ai-explain">AI Explain (Cached)</button>
          </div>
        </div>

        <div style="padding:14px;border-radius:10px;background:#0a0a0d;border:1px solid rgba(255,255,255,0.14);display:flex;flex-direction:column;gap:8px">
          <div class="pop-title">Direct Sub-Core Chat (Ask or Edit Only This Module)</div>
          <div style="display:flex;gap:8px">
            <input id="subcore-chat-input" class="field" placeholder="e.g. Explain this module or add retries..." />
            <button class="btn primary sm" id="btn-subcore-send">Send</button>
          </div>
        </div>
      `;

      if (sc.routes?.length) {
        html += `<div class="pop-title">Endpoints &amp; MCP Tools</div><div class="ev-item">${sc.routes.map(escapeHtml).join(" · ")}</div>`;
      }
      if (sc.exports?.length) {
        html += `<div class="pop-title">Exported Symbols</div><div class="ev-item">${sc.exports.map(escapeHtml).join(", ")}</div>`;
      }
      if (sc.outgoing?.length || sc.incoming?.length) {
        html += `<div class="pop-title">Dependency Graph</div>`;
        if (sc.outgoing?.length) {
          html += `<div class="ev-item"><strong>Calls / Imports →</strong> ${sc.outgoing.map((d) => `${escapeHtml(d.name)} (${d.weight})`).join(", ")}</div>`;
        }
        if (sc.incoming?.length) {
          html += `<div class="ev-item"><strong>Used By ←</strong> ${sc.incoming.map((d) => `${escapeHtml(d.name)} (${d.weight})`).join(", ")}</div>`;
        }
      }

      html += `<div class="pop-title">Files in Sub-Core (${sc.files.length})</div>`;
      for (const f of sc.files) {
        html += `<div class="ev-item sc-file-item" data-file="${escapeHtml(f.file)}" style="cursor:pointer">
          <div><strong style="color:#ffffff">${escapeHtml(f.name)}</strong> <span style="color:#71717a">(${f.loc} LOC · click to inspect/edit)</span></div>
          <div style="color:#71717a;font-size:10px;margin-top:2px">${escapeHtml(f.file)}</div>
        </div>`;
      }
      drawerBody.innerHTML = html;

      drawerBody.querySelectorAll(".sc-file-item").forEach((el) => {
        el.onclick = () => {
          const filePath = el.getAttribute("data-file");
          if (filePath) {
            openInspector({
              id: `file:${filePath}`,
              file: filePath,
              label: filePath.split("/").pop(),
              zone: sc.core,
              events: [],
            });
          }
        };
      });

      const scScopePayload = {
        kind: "subcore",
        core: sc.core,
        subCoreName: sc.name,
        summary: sc.summary,
        files: sc.files.map((f) => f.file),
        exports: sc.exports || [],
        routes: sc.routes || [],
        outgoing: (sc.outgoing || []).map((d) => d.name),
      };

      document.getElementById("btn-scope-subcore").onclick = () => {
        setTargetContext(scScopePayload);
        flashSync(`SCOPED CHAT → ${sc.name.toUpperCase()}`);
      };

      const subInput = document.getElementById("subcore-chat-input");
      const sendSubPrompt = async () => {
        const q = subInput.value.trim();
        if (!q) return;
        subInput.value = "";
        await root.mission?.harnessConfig({
          backend: backendSel.value,
          model: modelInput.value.trim(),
        });
        root.mission?.harnessSend(q, scScopePayload, []);
      };
      document.getElementById("btn-subcore-send").onclick = sendSubPrompt;
      subInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") sendSubPrompt();
      });

      const btnExplain = document.getElementById("btn-ai-explain");
      btnExplain.onclick = async () => {
        btnExplain.textContent = "Explaining...";
        const res = await root.mission?.explainSubCore(sc);
        if (res?.ok && res.summary) {
          sc.summary = res.summary;
          const el = document.getElementById("sc-summary");
          if (el) el.textContent = res.summary;
          btnExplain.textContent = res.cached ? "Cached ✓" : "Explained ✓";
        } else {
          btnExplain.textContent = "AI Explain";
        }
      };
    }

    async function openInspector(node) {
      activeCmEditor = null;
      map.selectedNodeId = node.id;
      drawerTitle.textContent = node.file || node.tool || node.label;
      drawerSub.textContent = `PLATFORM: ${String(node.zone || "code").toUpperCase()} · ${(node.events || []).length} events`;
      drawer.classList.add("open");

      let html = "";
      if (node.blockedGate && !node.blockedGate.resolved) {
        html += `
          <div class="gate-box">
            <div style="font-family:Consolas,monospace;font-size:11px;font-weight:700;letter-spacing:0.8px;color:#ffffff">PERMISSION CHECK · ACTION PAUSED</div>
            <div style="font-size:12px;color:#d4d4d8;line-height:1.5">${escapeHtml(explainGateReason(node.blockedGate.detail))}</div>
            <div class="gate-cmd">${escapeHtml(node.blockedGate.detail || node.blockedGate.label)}</div>
            <div style="display:flex;gap:8px">
              <button class="btn" id="gate-block" style="flex:1">Block (Safe)</button>
              <button class="btn allow" id="gate-allow" style="flex:1">Allow Once</button>
            </div>
          </div>
        `;
      }

      let fullCode = null;
      let diffText = "";
      if (node.file) {
        const [fileRes, diffRes] = await Promise.all([
          root.mission?.readFile?.(node.file),
          root.mission?.getDiff?.(node.file),
        ]);
        if (fileRes?.ok) fullCode = fileRes;
        diffText =
          (node.events || []).find((e) => e.diff)?.diff || diffRes?.diff || "";

        html += `
          <div style="display:flex;gap:6px;align-items:center;padding:8px 10px;border-radius:8px;background:#0a0a0d;border:1px solid rgba(255,255,255,0.14)">
            <input id="file-ai-input" class="field" style="flex:1;padding:5px 8px;font-size:11.5px" placeholder="Ask or edit ${escapeHtml(node.file.split("/").pop())}..." />
            <button class="btn primary sm" id="btn-file-ai-send">Ask / Edit</button>
            <button class="btn sm" id="btn-file-ai-explain" title="Instant 0-token local code breakdown">Explain (0-tok)</button>
          </div>
          <div id="file-explain-box" style="display:none;padding:10px 12px;border-radius:8px;background:#0b0c12;border:1px solid rgba(191,211,245,0.28);font-size:11.5px;line-height:1.55;color:#e4e4e7"></div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div class="code-tabs">
              <button class="code-tab active" id="tab-code">Code${fullCode ? ` (${fullCode.lines}L)` : ""}</button>
              <button class="code-tab" id="tab-edit">Edit</button>
              <button class="code-tab" id="tab-diff">Git Diff</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <button class="btn cyan" id="btn-save-code" style="display:none;padding:3px 10px;font-size:10.5px">Save (Ctrl+S)</button>
              <span style="font-family:Consolas,monospace;font-size:10px;color:#64748b">${fullCode ? `${(fullCode.bytes / 1024).toFixed(1)} KB` : ""}</span>
            </div>
          </div>
          <div id="pane-code">
            <pre class="code-view">${fullCode ? renderCodeWithLineNumbers(fullCode.content) : '<span style="color:#64748b">File not found on disk.</span>'}</pre>
          </div>
          <div id="pane-edit" style="display:none">
            <textarea class="code-editor" id="code-editor-area" spellcheck="false"></textarea>
          </div>
          <div id="pane-diff" style="display:none">
            <pre class="diff">${formatDiffHtml(diffText)}</pre>
          </div>
        `;
      }

      if ((node.events || []).length) {
        html += `<div class="pop-title">Recent Activity</div>`;
        for (const ev of node.events.slice(0, 8)) {
          const time = new Date(ev.ts).toLocaleTimeString();
          html += `<div class="ev-item"><div><strong>${escapeHtml(ev.agent)}</strong> · ${escapeHtml(String(ev.type || "").replace("_", " "))}</div><div style="color:#94a3b8;font-size:10px;margin-top:2px">${escapeHtml(ev.detail || ev.label)} · ${time}</div></div>`;
        }
      }
      drawerBody.innerHTML = html;

      const tabCode = document.getElementById("tab-code");
      const tabEdit = document.getElementById("tab-edit");
      const tabDiff = document.getElementById("tab-diff");
      const paneCode = document.getElementById("pane-code");
      const paneEdit = document.getElementById("pane-edit");
      const paneDiff = document.getElementById("pane-diff");
      const editorArea = document.getElementById("code-editor-area");
      const btnSaveCode = document.getElementById("btn-save-code");
      if (editorArea && fullCode) editorArea.value = fullCode.content;

      if (tabCode && tabEdit && tabDiff) {
        let cmErrorLine = null;
        const doSave = async () => {
          if (!node.file || !editorArea) return;
          const nextContent = activeCmEditor
            ? activeCmEditor.getValue()
            : editorArea.value;
          const r = await root.mission?.saveFile(node.file, nextContent);
          if (r?.ok) {
            if (activeCmEditor && cmErrorLine != null) {
              activeCmEditor.removeLineClass(
                cmErrorLine,
                "background",
                "cm-err-line",
              );
              cmErrorLine = null;
            }
            if (r.verified === false && r.verification) {
              const lineNum = Number(r.verification.line) || null;
              const lineTag = lineNum ? ` L${lineNum}` : "";
              showToast(
                `Saved ${node.file} — syntax error${lineTag}: ${String(r.verification.message || r.verification.error || "").slice(0, 80)}`,
                true,
              );
              flashSync(`SAVED WITH SYNTAX ERROR${lineTag}`);
              if (activeCmEditor && lineNum && lineNum >= 1) {
                cmErrorLine = lineNum - 1;
                activeCmEditor.addLineClass(
                  cmErrorLine,
                  "background",
                  "cm-err-line",
                );
                activeCmEditor.setCursor({ line: cmErrorLine, ch: 0 });
                activeCmEditor.scrollIntoView({ line: cmErrorLine, ch: 0 }, 80);
              }
            } else {
              showToast(`Saved & verified ${node.file} (${r.lines}L) ✓`);
              flashSync(`SAVED & VERIFIED · ${node.file}`);
              openInspector(node);
            }
          }
        };

        const ensureCodeMirror = () => {
          if (activeCmEditor || !editorArea || !root.CodeMirror) return;
          activeCmEditor = root.CodeMirror.fromTextArea(editorArea, {
            mode: detectCodeMirrorMode(node.file),
            theme: "arkhim-mono",
            lineNumbers: true,
            tabSize: 2,
            indentUnit: 2,
            matchBrackets: true,
            autoCloseBrackets: true,
            styleActiveLine: true,
            extraKeys: {
              "Ctrl-S": () => doSave(),
              "Cmd-S": () => doSave(),
            },
          });
        };

        const showPane = (which) => {
          tabCode.classList.toggle("active", which === "code");
          tabEdit.classList.toggle("active", which === "edit");
          tabDiff.classList.toggle("active", which === "diff");
          paneCode.style.display = which === "code" ? "block" : "none";
          paneEdit.style.display = which === "edit" ? "block" : "none";
          paneDiff.style.display = which === "diff" ? "block" : "none";
          btnSaveCode.style.display = which === "edit" ? "inline-flex" : "none";
          if (which === "edit") {
            if (
              !drawer.classList.contains("wide") &&
              !drawer.classList.contains("full")
            ) {
              drawer.classList.add("wide");
              btnWidenDrawer.textContent = "Full";
            }
            ensureCodeMirror();
            if (activeCmEditor) {
              setTimeout(() => {
                activeCmEditor.refresh();
                activeCmEditor.focus();
              }, 240);
            } else {
              editorArea?.focus();
            }
          }
        };
        tabCode.onclick = () => showPane("code");
        tabEdit.onclick = () => showPane("edit");
        tabDiff.onclick = () => showPane("diff");

        btnSaveCode.onclick = doSave;

        const fileAiInput = drawerBody.querySelector("#file-ai-input");
        const btnFileAiSend = drawerBody.querySelector("#btn-file-ai-send");
        const btnFileAiExplain = drawerBody.querySelector(
          "#btn-file-ai-explain",
        );
        const dispatchFilePrompt = (promptText) => {
          const mainPrompt = document.getElementById("prompt-input");
          const mainSend = document.getElementById("btn-send");
          if (mainPrompt && mainSend) {
            mainPrompt.value = promptText;
            mainSend.click();
            drawer.classList.remove("open", "wide", "full");
            btnWidenDrawer.textContent = "Widen";
          }
        };
        if (btnFileAiSend && fileAiInput) {
          const runAsk = () => {
            const q = fileAiInput.value.trim();
            if (!q) return;
            fileAiInput.value = "";
            dispatchFilePrompt(`In ${node.file}: ${q}`);
          };
          btnFileAiSend.onclick = runAsk;
          fileAiInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              runAsk();
            }
          });
        }
        if (btnFileAiExplain) {
          const explainBox = drawerBody.querySelector("#file-explain-box");
          btnFileAiExplain.onclick = () => {
            if (!explainBox) return;
            if (explainBox.style.display === "block") {
              explainBox.style.display = "none";
              return;
            }
            const src = fullCode?.content || "";
            const lines = src ? src.split(/\r?\n/).length : 0;
            const imports = Array.from(
              new Set([
                ...[
                  ...src.matchAll(
                    /(?:import\s+.*?\s+from\s+["']([^"']+)["']|require\(["']([^"']+)["']\))/g,
                  ),
                ].map((m) => m[1] || m[2]),
              ]),
            ).slice(0, 8);
            const funcs = Array.from(
              new Set([
                ...[
                  ...src.matchAll(
                    /(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
                  ),
                ].map((m) => m[1]),
                ...[...src.matchAll(/class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)].map(
                  (m) => `class ${m[1]}`,
                ),
                ...[
                  ...src.matchAll(/def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g),
                ].map((m) => m[1]),
                ...[
                  ...src.matchAll(/pub\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)/g),
                ].map((m) => m[1]),
              ]),
            ).slice(0, 10);
            const firstComment = (src.match(
              /^\s*(?:\/\/|#|\/\*)\s*(.{8,140})/,
            ) || [])[1];
            explainBox.innerHTML = `
              <div style="font-family:var(--mono);font-size:10px;color:#bfd3f5;letter-spacing:0.12em;margin-bottom:6px">0-TOKEN INSTANT BREAKDOWN · ${lines} LINES</div>
              ${firstComment ? `<div style="margin-bottom:6px;color:#ffffff">${escapeHtml(firstComment.replace(/\*\/$/, "").trim())}</div>` : ""}
              <div><strong style="color:#a1a1aa">Symbols (${funcs.length}):</strong> ${funcs.length ? escapeHtml(funcs.join(", ")) : "No top-level functions detected"}</div>
              <div><strong style="color:#a1a1aa">Imports (${imports.length}):</strong> ${imports.length ? escapeHtml(imports.join(", ")) : "Zero external imports (standalone)"}</div>
            `;
            explainBox.style.display = "block";
          };
        }
        editorArea?.addEventListener("keydown", (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            doSave();
          }
        });
      }

      const btnBlock = document.getElementById("gate-block");
      const btnAllow = document.getElementById("gate-allow");
      if (btnBlock) {
        btnBlock.onclick = () => resolvePolicyGate(node.id, "blocked");
      }
      if (btnAllow) {
        btnAllow.onclick = () => resolvePolicyGate(node.id, "allowed");
      }
    }

    btnWidenDrawer.onclick = () => {
      if (drawer.classList.contains("full")) {
        drawer.classList.remove("full", "wide");
        btnWidenDrawer.textContent = "Widen";
      } else if (drawer.classList.contains("wide")) {
        drawer.classList.remove("wide");
        drawer.classList.add("full");
        btnWidenDrawer.textContent = "Compact";
      } else {
        drawer.classList.add("wide");
        btnWidenDrawer.textContent = "Full";
      }
      if (activeCmEditor) setTimeout(() => activeCmEditor.refresh(), 240);
    };
    document.getElementById("btn-close-drawer").onclick = () => {
      drawer.classList.remove("open", "wide", "full");
      btnWidenDrawer.textContent = "Widen";
      map.selectedNodeId = null;
      activeCmEditor = null;
    };

    return {
      showPolicyGateBanner,
      resolvePolicyGate,
      openSubCoreInspector,
      openInspector,
    };
  }

  root.createInspectorController = createInspectorController;
})(typeof window !== "undefined" ? window : globalThis);
