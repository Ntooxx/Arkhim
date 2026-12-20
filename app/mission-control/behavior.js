// ARKHIM Milestone P8 — 0-Token Static Behavior, State-Machine & Pipeline Extractor
// Deterministically discovers:
// 1. switch (state/phase/mode/status) machines & state reassignments inside each case
// 2. Declarative transition tables & XState-like `states: { ... }` configs
// 3. Express/IPC/MCP handler pipelines
// Also provides an edge-triggered, rate-capped runtime trace helper (<2ms overhead).
const fs = require("node:fs");
const path = require("node:path");
const { normalizePath } = require("./classifier");
const { isSensitivePath } = require("./collector");

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-dive",
  "build",
  ".next",
  "target",
  "coverage",
]);

const CODE_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".html",
  ".htm",
]);

function walkWorkspaceCode(workspaceRoot, maxFiles = 200) {
  const root = path.resolve(workspaceRoot);
  const files = [];

  function walk(dir, depth) {
    if (depth > 5 || files.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (files.length >= maxFiles) break;
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".env")) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(abs, depth + 1);
      } else if (CODE_EXTS.has(path.extname(e.name).toLowerCase())) {
        const rel = normalizePath(abs, root);
        if (isSensitivePath(rel)) continue;
        try {
          const st = fs.statSync(abs);
          if (st.size > 300 * 1024) continue;
          files.push({ abs, rel });
        } catch {}
      }
    }
  }
  walk(root, 0);
  return files;
}

function lineAt(content, index) {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function extractBalancedBlock(text, openBraceIdx) {
  let depth = 0;
  let quote = null;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(openBraceIdx + 1, i);
    }
  }
  return "";
}

function extractSwitchMachines(content, relFile) {
  const machines = [];
  const switchRe =
    /\bswitch\s*\(\s*([A-Za-z0-9_$.]*(?:state|phase|mode|status|stage|fsm)[A-Za-z0-9_$.]*)\s*\)\s*\{/gi;
  let m;
  let idx = 0;

  while ((m = switchRe.exec(content)) !== null) {
    const expr = m[1].trim();
    const braceIdx = m.index + m[0].length - 1;
    const body = extractBalancedBlock(content, braceIdx);
    if (!body) continue;
    const switchStartLine = lineAt(content, braceIdx);

    const caseRe =
      /\bcase\s+(?:["'`]([A-Za-z0-9_:-]+)["'`]|([A-Z][A-Z0-9_]+(?:\.[A-Z0-9_]+)?))\s*:/g;
    const cases = [];
    let cm;
    while ((cm = caseRe.exec(body)) !== null) {
      const stateName = (cm[1] || cm[2] || "").split(".").pop();
      if (!stateName) continue;
      cases.push({
        name: stateName,
        index: cm.index,
        line: switchStartLine + lineAt(body, cm.index) - 1,
      });
    }
    if (cases.length < 2) continue;

    const statesMap = new Map();
    const transitions = [];
    const varTail = expr.split(".").pop();
    const assignRe = new RegExp(
      `(?:\\b(?:this\\.|[A-Za-z0-9_]+\\.)?${varTail}\\s*=|set[A-Za-z]*State\\s*\\(|transitionTo\\s*\\(|arkhimTrace\\s*\\([^,]+,\\s*[^,]+,\\s*)\\s*(?:["'\`]([A-Za-z0-9_:-]+)["'\`]|[A-Z][A-Z0-9_]*\\.([A-Z0-9_]+))`,
      "gi",
    );

    for (let i = 0; i < cases.length; i++) {
      const cur = cases[i];
      statesMap.set(cur.name, { id: cur.name, line: cur.line, file: relFile });
      const sliceEnd = i + 1 < cases.length ? cases[i + 1].index : body.length;
      const caseBody = body.slice(cur.index, sliceEnd);

      let am;
      assignRe.lastIndex = 0;
      while ((am = assignRe.exec(caseBody)) !== null) {
        const toName = am[1] || am[2];
        if (!toName || toName === cur.name) continue;
        if (!statesMap.has(toName)) {
          statesMap.set(toName, {
            id: toName,
            line: cur.line,
            file: relFile,
          });
        }
        const tLine = switchStartLine + lineAt(body, cur.index + am.index) - 1;
        if (!transitions.some((t) => t.from === cur.name && t.to === toName)) {
          transitions.push({
            from: cur.name,
            to: toName,
            trigger: `L${tLine}`,
            file: relFile,
            line: tLine,
          });
        }
      }
    }

    const baseName = path.basename(relFile, path.extname(relFile));
    idx++;
    machines.push({
      id: `fsm:${relFile}:${idx}`,
      name: `${baseName} (${expr})`,
      kind: "state-machine",
      file: relFile,
      line: switchStartLine,
      states: Array.from(statesMap.values()),
      transitions,
    });
  }
  return machines;
}

function extractDeclarativeMachines(content, relFile) {
  const machines = [];
  // Match XState-like `states: { idle: { on: { START: "running" } } }` or `TRANSITIONS = { idle: ["running", "dead"] }`
  const tableRe =
    /\b(?:const|let|var|window\.)\s*([A-Za-z0-9_]*(?:TRANSITIONS|STATES|FSM|STATE_MACHINE|__ARKHIM_FSM__)[A-Za-z0-9_]*)\s*=\s*\{/g;
  let m;
  while ((m = tableRe.exec(content)) !== null) {
    const varName = m[1];
    const braceIdx = m.index + m[0].length - 1;
    const body = extractBalancedBlock(content, braceIdx);
    if (!body) continue;
    const startLine = lineAt(content, braceIdx);
    const statesMap = new Map();
    const transitions = [];

    // Pattern A: stateName: ["nextA", "nextB"]
    const arrRe = /([A-Za-z0-9_]+)\s*:\s*\[([^\]]*)\]/g;
    let am;
    while ((am = arrRe.exec(body)) !== null) {
      const from = am[1];
      const line = startLine + lineAt(body, am.index) - 1;
      statesMap.set(from, { id: from, line, file: relFile });
      const targets = [...am[2].matchAll(/["'`]([A-Za-z0-9_:-]+)["'`]/g)].map(
        (x) => x[1],
      );
      for (const to of targets) {
        if (!statesMap.has(to)) {
          statesMap.set(to, { id: to, line, file: relFile });
        }
        transitions.push({
          from,
          to,
          trigger: `${from}→${to}`,
          file: relFile,
          line,
        });
      }
    }

    // Pattern B: stateName: { on: { EVENT: "nextState" } }
    if (!transitions.length) {
      const stateObjRe = /([A-Za-z0-9_]+)\s*:\s*\{/g;
      let sm;
      while ((sm = stateObjRe.exec(body)) !== null) {
        const from = sm[1];
        if (from === "on" || from === "meta") continue;
        const inner = extractBalancedBlock(body, sm.index + sm[0].length - 1);
        const onMatch = inner.match(/\bon\s*:\s*\{/);
        if (!onMatch) continue;
        const onBody = extractBalancedBlock(
          inner,
          onMatch.index + onMatch[0].length - 1,
        );
        const line = startLine + lineAt(body, sm.index) - 1;
        statesMap.set(from, { id: from, line, file: relFile });
        const evRe =
          /([A-Za-z0-9_]+)\s*:\s*(?:["'`]([A-Za-z0-9_:-]+)["'`]|\{\s*target\s*:\s*["'`]([A-Za-z0-9_:-]+)["'`])/g;
        let em;
        while ((em = evRe.exec(onBody)) !== null) {
          const trigger = em[1];
          const to = em[2] || em[3];
          if (!to) continue;
          if (!statesMap.has(to)) {
            statesMap.set(to, { id: to, line, file: relFile });
          }
          transitions.push({ from, to, trigger, file: relFile, line });
        }
      }
    }

    if (statesMap.size >= 2 && transitions.length >= 1) {
      machines.push({
        id: `decl:${relFile}:${varName}`,
        name: varName,
        kind: "transition-table",
        file: relFile,
        line: startLine,
        states: Array.from(statesMap.values()),
        transitions,
      });
    }
  }
  return machines;
}

function extractHandlerPipelines(files) {
  const handlers = [];
  const ipcRe = /\bipcMain\.handle\(\s*["'`]([^"'`]+)["'`]/g;
  const routeRe =
    /\b(?:app|router)\.(get|post|put|delete|patch)\(\s*["'`]([^"'`]+)["'`]/gi;

  for (const { abs, rel } of files) {
    let content;
    try {
      content = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    let m;
    while ((m = ipcRe.exec(content)) !== null) {
      handlers.push({
        kind: "IPC",
        name: m[1],
        file: rel,
        line: lineAt(content, m.index),
      });
    }
    while ((m = routeRe.exec(content)) !== null) {
      handlers.push({
        kind: m[1].toUpperCase(),
        name: `${m[1].toUpperCase()} ${m[2]}`,
        file: rel,
        line: lineAt(content, m.index),
      });
    }
  }

  if (handlers.length < 2) return null;
  const top = handlers.slice(0, 8);
  const states = [
    { id: "Client", line: 1, file: top[0].file },
    ...top.map((h) => ({ id: h.name, line: h.line, file: h.file })),
    { id: "Response", line: 1, file: top[0].file },
  ];
  const transitions = [];
  for (const h of top) {
    transitions.push({
      from: "Client",
      to: h.name,
      trigger: h.kind,
      file: h.file,
      line: h.line,
    });
    transitions.push({
      from: h.name,
      to: "Response",
      trigger: "return",
      file: h.file,
      line: h.line,
    });
  }
  return {
    id: "pipeline:handlers",
    name: `IPC & API Pipeline (${handlers.length})`,
    kind: "pipeline",
    file: top[0].file,
    line: top[0].line,
    states,
    transitions,
  };
}

function analyzeBehavior(workspaceRoot) {
  const t0 = performance.now();
  const files = walkWorkspaceCode(workspaceRoot);
  const machines = [];

  for (const { abs, rel } of files) {
    let content;
    try {
      content = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    machines.push(...extractSwitchMachines(content, rel));
    machines.push(...extractDeclarativeMachines(content, rel));
  }

  const pipeline = extractHandlerPipelines(files);
  if (pipeline) machines.push(pipeline);

  return {
    workspaceRoot: path.resolve(workspaceRoot),
    analyzeMs: Math.round((performance.now() - t0) * 10) / 10,
    machines: machines.slice(0, 16),
    totalMachines: machines.length,
    totalStates: machines.reduce((s, m) => s + m.states.length, 0),
    totalTransitions: machines.reduce((s, m) => s + m.transitions.length, 0),
  };
}

// Edge-triggered, rate-capped runtime trace gate (prevents 60fps loop IPC flooding)
function createEdgeTriggeredTracer({ minIntervalMs = 65, onEmit } = {}) {
  const lastStateByMachine = new Map();
  const lastEmitByMachine = new Map();
  let emitted = 0;
  let droppedDuplicates = 0;
  let droppedRateLimit = 0;

  return {
    trace(machine, fromState, toState, trigger = "", meta = {}) {
      const m = String(machine || "DefaultFSM").slice(0, 48);
      const to = String(toState || "").slice(0, 48);
      if (!to) return { emitted: false, reason: "EMPTY_TARGET_STATE" };
      const prev =
        fromState != null && String(fromState).trim()
          ? String(fromState).slice(0, 48)
          : lastStateByMachine.get(m) || "Init";

      // Edge-triggered: skip identical steady-state ticks (e.g. 60fps loop staying in "Running")
      if (prev === to && !meta.force) {
        droppedDuplicates++;
        return { emitted: false, reason: "DUPLICATE_STATE" };
      }

      const now = performance.now();
      const lastAt = lastEmitByMachine.get(m) ?? -1e9;
      if (now - lastAt < minIntervalMs && !meta.force) {
        droppedRateLimit++;
        lastStateByMachine.set(m, to);
        return { emitted: false, reason: "RATE_CAPPED" };
      }

      lastStateByMachine.set(m, to);
      lastEmitByMachine.set(m, now);
      emitted++;

      const event = {
        type: "state_transition",
        machine: m,
        fromState: prev,
        toState: to,
        trigger: String(trigger || "").slice(0, 48),
        file: meta.file ? String(meta.file) : "",
        line: meta.line ? Number(meta.line) : null,
        ts: Date.now(),
      };
      onEmit?.(event);
      return { emitted: true, event };
    },
    stats() {
      return { emitted, droppedDuplicates, droppedRateLimit };
    },
  };
}

module.exports = {
  analyzeBehavior,
  extractSwitchMachines,
  extractDeclarativeMachines,
  createEdgeTriggeredTracer,
};
