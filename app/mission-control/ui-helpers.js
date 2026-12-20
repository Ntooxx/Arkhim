// ARKHIM Shared UI Helpers & Pure Monochrome Syntax Highlighter (0 dependencies)
// Works in both Electron renderer (window.arkhimUi) and Node unit tests (module.exports).
(function initArkhimUi(root) {
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatUsd(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n) || n <= 0) return "$0.000";
    return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`;
  }

  function formatDiffHtml(diffText) {
    if (!diffText || !diffText.trim()) {
      return '<span style="color:#64748b">No uncommitted git diff for this node yet.</span>';
    }
    return diffText
      .split(/\r?\n/)
      .map((line) => {
        const esc = escapeHtml(line);
        if (line.startsWith("+") && !line.startsWith("+++"))
          return `<span class="diff-add">${esc}</span>`;
        if (line.startsWith("-") && !line.startsWith("---"))
          return `<span class="diff-del">${esc}</span>`;
        if (line.startsWith("@@"))
          return `<span class="diff-hunk">${esc}</span>`;
        return esc;
      })
      .join("\n");
  }

  // Single-pass token scanner so HTML tags we emit are never re-matched.
  // Pure ARKHIM monochrome palette: bright white keywords, soft silver strings,
  // muted grey comments, crisp tabular numbers — zero neon clutter.
  const TOKEN_RE =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|async|await|return|class|extends|new|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|import|export|from|default|typeof|interface|type|enum|pub|fn|struct|impl|match|mut|def|self|None|True|False|true|false|null|undefined)\b|\b(\d+(?:\.\d+)?)\b/g;

  function highlightLineMonochrome(line) {
    let out = "";
    let last = 0;
    TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = TOKEN_RE.exec(line)) !== null) {
      if (m.index > last) out += escapeHtml(line.slice(last, m.index));
      const full = m[0];
      if (m[1]) {
        out += `<span class="syn-com">${escapeHtml(full)}</span>`;
      } else if (m[2]) {
        out += `<span class="syn-str">${escapeHtml(full)}</span>`;
      } else if (m[3]) {
        out += `<span class="syn-kw">${escapeHtml(full)}</span>`;
      } else if (m[4]) {
        out += `<span class="syn-num">${escapeHtml(full)}</span>`;
      } else {
        out += escapeHtml(full);
      }
      last = m.index + full.length;
    }
    if (last < line.length) out += escapeHtml(line.slice(last));
    return out;
  }

  function renderCodeWithLineNumbers(codeText) {
    const lines = String(codeText || "").split(/\r?\n/);
    // Keep very huge files fast by capping highlighting above 2500 lines
    const useHighlight = lines.length <= 2500;
    return lines
      .map((line, i) => {
        const body = useHighlight
          ? highlightLineMonochrome(line)
          : escapeHtml(line);
        return `<span class="code-ln">${i + 1}</span>${body}`;
      })
      .join("\n");
  }

  function explainGateReason(detail) {
    const d = String(detail || "");
    if (/DELETE/i.test(d)) {
      return "Action: Delete workspace file. If you click Allow Once, this file will be removed from disk (still recoverable via Rewind).";
    }
    if (/START_SERVER|SERVER/i.test(d)) {
      return "Action: Launch local background server. If you click Allow Once, the agent can run and stream the dev server command shown below.";
    }
    if (/DESTRUCTIVE|SHELL|COMMAND/i.test(d)) {
      return "Action: Execute terminal command. ARKHIM paused this by default for safety. Only click Allow Once if you recognize the exact command below and trust its effect.";
    }
    return "Permission check: ARKHIM paused this sensitive action. Read the exact target below — click Allow Once to permit it, or Block (Safe) to refuse.";
  }

  function humanGitStatus(code) {
    const c = String(code || "").trim();
    if (c === "??") return "New file";
    if (c.includes("M")) return "Modified";
    if (c.includes("A")) return "Added";
    if (c.includes("D")) return "Deleted";
    if (c.includes("R")) return "Renamed";
    return c || "Changed";
  }

  const api = {
    escapeHtml,
    formatUsd,
    formatDiffHtml,
    highlightLineMonochrome,
    renderCodeWithLineNumbers,
    explainGateReason,
    humanGitStatus,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.arkhimUi = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
