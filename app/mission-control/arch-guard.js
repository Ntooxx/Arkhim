// ARKHIM Phase 2 — Active Spatial Architecture Guardrail
// Turns the static Spatial Map (analyzer.js) from a passive diagram into an
// executable architecture contract (arkhim.arch.json):
//   1. Save/load declared architecture contracts & baselines
//   2. Detect circular dependencies & forbidden cross-layer imports at 0 tokens
//   3. Compute pre-flight Impact Radius before write_file / edit_file / replace_lines
//   4. Generate Semantic Diffs (public symbols, routes, dependency edges) per agent run

const fs = require("node:fs");
const path = require("node:path");
const { analyzeWorkspace } = require("./analyzer");

const CONTRACT_FILENAME = "arkhim.arch.json";

function flattenAnalysisFiles(analysis) {
  const files = [];
  const cores = analysis?.cores || {};
  for (const coreObj of Object.values(cores)) {
    for (const sc of coreObj?.subCores || []) {
      for (const f of sc.files || []) {
        files.push({
          ...f,
          core: sc.core,
          subCoreId: sc.id,
          subCoreName: sc.name,
        });
      }
    }
  }
  return files;
}

function normalizeRel(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function matchesSelector(fileObj, selector) {
  const sel = String(selector || "").trim();
  if (!sel) return false;
  const rel = normalizeRel(fileObj.file);
  if (sel === fileObj.core || sel === fileObj.subCoreId) return true;
  if (
    fileObj.subCoreName &&
    sel.toLowerCase() === fileObj.subCoreName.toLowerCase()
  ) {
    return true;
  }
  const cleanSel = normalizeRel(sel);
  if (cleanSel.endsWith("/**")) {
    const prefix = cleanSel.slice(0, -3);
    return rel === prefix || rel.startsWith(prefix + "/");
  }
  if (cleanSel.endsWith("/*")) {
    const prefix = cleanSel.slice(0, -2);
    return (
      rel.startsWith(prefix + "/") &&
      !rel.slice(prefix.length + 1).includes("/")
    );
  }
  if (cleanSel.endsWith("/")) {
    return rel.startsWith(cleanSel);
  }
  return rel === cleanSel || rel.startsWith(cleanSel + "/");
}

function loadArchitectureContract(workspaceRoot) {
  const candidates = [
    path.join(workspaceRoot, CONTRACT_FILENAME),
    path.join(workspaceRoot, ".arkhim", "arch.json"),
  ];
  for (const full of candidates) {
    if (!fs.existsSync(full)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
      if (!parsed || typeof parsed !== "object") continue;
      return { ...parsed, _file: full };
    } catch (err) {
      return {
        invalid: true,
        _file: full,
        error: `Invalid ${path.basename(full)}: ${err?.message || "parse error"}`,
      };
    }
  }
  return null;
}

function saveArchitectureContract(
  workspaceRoot,
  {
    analysis = null,
    forbidCycles = true,
    forbidEdges = [],
    maxFileLoc = null,
  } = {},
) {
  const snap = analysis || analyzeWorkspace(workspaceRoot);
  const files = flattenAnalysisFiles(snap);
  const subCores = [];
  for (const coreObj of Object.values(snap?.cores || {})) {
    for (const sc of coreObj?.subCores || []) {
      subCores.push({
        id: sc.id,
        core: sc.core,
        name: sc.name,
        fileCount: sc.fileCount,
      });
    }
  }
  const edges = (snap?.edges || []).map((e) => `${e.from}->${e.to}`).sort();
  const contract = {
    version: 1,
    forbidCycles: Boolean(forbidCycles),
    forbidEdges: Array.isArray(forbidEdges) ? forbidEdges : [],
    ...(Number.isFinite(Number(maxFileLoc))
      ? { maxFileLoc: Number(maxFileLoc) }
      : {}),
    baseline: {
      generatedAt: new Date().toISOString(),
      fileCount: files.length,
      subCores,
      edges,
    },
  };
  const outPath = path.join(workspaceRoot, CONTRACT_FILENAME);
  fs.writeFileSync(outPath, JSON.stringify(contract, null, 2) + "\n", "utf8");
  return { ok: true, file: outPath, contract };
}

function findDependencyCycles(files) {
  const adj = new Map();
  for (const f of files) {
    adj.set(normalizeRel(f.file), (f.dependencies || []).map(normalizeRel));
  }

  const visited = new Set();
  const inStack = new Set();
  const stack = [];
  const seenCycleKeys = new Set();
  const cycles = [];

  function dfs(node) {
    visited.add(node);
    inStack.add(node);
    stack.push(node);

    for (const next of adj.get(node) || []) {
      if (!adj.has(next)) continue;
      if (!visited.has(next)) {
        dfs(next);
      } else if (inStack.has(next)) {
        const idx = stack.indexOf(next);
        if (idx !== -1) {
          const cyclePath = [...stack.slice(idx), next];
          // Canonicalize cycle rotation for deduplication
          const loop = cyclePath.slice(0, -1);
          const minNode = [...loop].sort()[0];
          const minIdx = loop.indexOf(minNode);
          const canonical = [
            ...loop.slice(minIdx),
            ...loop.slice(0, minIdx),
            minNode,
          ].join(" -> ");
          if (!seenCycleKeys.has(canonical)) {
            seenCycleKeys.add(canonical);
            cycles.push({
              nodes: cyclePath,
              label: canonical,
            });
          }
        }
      }
    }

    stack.pop();
    inStack.delete(node);
  }

  for (const node of adj.keys()) {
    if (!visited.has(node)) dfs(node);
  }
  return cycles;
}

function evaluateArchitectureDrift(analysis, contract) {
  if (!contract) {
    return {
      ok: true,
      hasContract: false,
      violations: [],
      cycles: [],
      forbiddenEdges: [],
      driftEdges: [],
      summary: "No architecture contract (arkhim.arch.json) configured.",
    };
  }
  if (contract.invalid) {
    return {
      ok: false,
      hasContract: true,
      violations: [{ kind: "invalid_contract", detail: contract.error }],
      cycles: [],
      forbiddenEdges: [],
      driftEdges: [],
      summary: contract.error,
    };
  }

  const files = flattenAnalysisFiles(analysis);
  const byPath = new Map(files.map((f) => [normalizeRel(f.file), f]));
  const violations = [];

  // 1. Circular dependencies
  const cycles = findDependencyCycles(files);
  if (contract.forbidCycles !== false && cycles.length > 0) {
    for (const c of cycles) {
      violations.push({
        kind: "cycle",
        detail: `Circular dependency: ${c.label}`,
        nodes: c.nodes,
      });
    }
  }

  // 2. Forbidden cross-layer edges
  const forbiddenEdges = [];
  const rules = Array.isArray(contract.forbidEdges) ? contract.forbidEdges : [];
  for (const f of files) {
    for (const depRel of f.dependencies || []) {
      const target = byPath.get(normalizeRel(depRel));
      if (!target) continue;
      for (const rule of rules) {
        if (!rule || !rule.from || !rule.to) continue;
        if (matchesSelector(f, rule.from) && matchesSelector(target, rule.to)) {
          const item = {
            kind: "forbidden_edge",
            from: f.file,
            to: target.file,
            rule: `${rule.from} -x-> ${rule.to}`,
            reason:
              rule.reason || `Forbidden import: ${rule.from} -> ${rule.to}`,
            detail: `Forbidden cross-layer import: ${f.file} -> ${target.file} (${rule.reason || `${rule.from} cannot depend on ${rule.to}`})`,
          };
          forbiddenEdges.push(item);
          violations.push(item);
        }
      }
    }
  }

  // 3. Optional maxFileLoc bloat check
  if (
    Number.isFinite(Number(contract.maxFileLoc)) &&
    Number(contract.maxFileLoc) > 0
  ) {
    const limit = Number(contract.maxFileLoc);
    for (const f of files) {
      if (f.loc > limit) {
        violations.push({
          kind: "file_bloat",
          file: f.file,
          loc: f.loc,
          limit,
          detail: `File ${f.file} exceeds maxFileLoc (${f.loc} > ${limit})`,
        });
      }
    }
  }

  // 4. Baseline sub-core edge drift (informational unless strictDrift: true)
  const baselineEdges = new Set(
    Array.isArray(contract?.baseline?.edges) ? contract.baseline.edges : [],
  );
  const driftEdges = [];
  if (baselineEdges.size > 0) {
    for (const e of analysis?.edges || []) {
      const key = `${e.from}->${e.to}`;
      if (!baselineEdges.has(key)) {
        driftEdges.push({ from: e.from, to: e.to, key });
        if (contract.strictDrift) {
          violations.push({
            kind: "baseline_drift",
            detail: `Undeclared cross-core dependency added: ${e.from} -> ${e.to}`,
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    hasContract: true,
    violations,
    cycles,
    forbiddenEdges,
    driftEdges,
    summary:
      violations.length === 0
        ? `Architecture contract green (${cycles.length} cycles, 0 forbidden edges).`
        : `${violations.length} architecture violation(s): ${violations
            .slice(0, 3)
            .map((v) => v.detail)
            .join(" | ")}`,
  };
}

function computeImpactRadius(analysis, targetRelPath) {
  const target = normalizeRel(targetRelPath);
  const files = flattenAnalysisFiles(analysis);
  const byPath = new Map(files.map((f) => [normalizeRel(f.file), f]));
  const reverseAdj = new Map();

  for (const f of files) {
    const src = normalizeRel(f.file);
    for (const dep of f.dependencies || []) {
      const d = normalizeRel(dep);
      if (!reverseAdj.has(d)) reverseAdj.set(d, new Set());
      reverseAdj.get(d).add(src);
    }
  }

  const directDependents = Array.from(reverseAdj.get(target) || []).sort();
  const visited = new Set([target]);
  const queue = [...directDependents];
  const transitiveDependents = [];

  while (queue.length > 0) {
    const cur = queue.shift();
    if (visited.has(cur)) continue;
    visited.add(cur);
    transitiveDependents.push(cur);
    for (const next of reverseAdj.get(cur) || []) {
      if (!visited.has(next)) queue.push(next);
    }
  }

  const affectedSubCores = Array.from(
    new Set(
      [target, ...transitiveDependents]
        .map((p) => byPath.get(p)?.subCoreId)
        .filter(Boolean),
    ),
  );
  const affectedTests = transitiveDependents.filter((p) => {
    const f = byPath.get(p);
    return (
      f?.core === "tests" ||
      /(^|\/)(test|tests|__tests__)\/|\.test\.|\.spec\./i.test(p)
    );
  });

  const count = transitiveDependents.length;
  const blastRadius = count >= 6 ? "high" : count >= 2 ? "medium" : "low";

  return {
    target,
    directDependents,
    transitiveDependents,
    affectedSubCores,
    affectedTests,
    blastRadius,
  };
}

function computeSemanticDiff(beforeAnalysis, afterAnalysis) {
  const beforeFiles = new Map(
    flattenAnalysisFiles(beforeAnalysis).map((f) => [normalizeRel(f.file), f]),
  );
  const afterFiles = new Map(
    flattenAnalysisFiles(afterAnalysis).map((f) => [normalizeRel(f.file), f]),
  );

  const addedFiles = [];
  const removedFiles = [];
  const addedExports = [];
  const removedExports = [];
  const addedRoutes = [];
  const removedRoutes = [];
  const addedEdges = [];
  const removedEdges = [];

  for (const [rel, f] of afterFiles.entries()) {
    if (!beforeFiles.has(rel)) {
      addedFiles.push(rel);
      for (const sym of f.exports || [])
        addedExports.push({ file: rel, symbol: sym });
      for (const r of f.routes || []) addedRoutes.push({ file: rel, route: r });
      for (const d of f.dependencies || [])
        addedEdges.push(`${rel} -> ${normalizeRel(d)}`);
      continue;
    }
    const prev = beforeFiles.get(rel);
    const prevExp = new Set(prev.exports || []);
    const nextExp = new Set(f.exports || []);
    for (const sym of nextExp) {
      if (!prevExp.has(sym)) addedExports.push({ file: rel, symbol: sym });
    }
    for (const sym of prevExp) {
      if (!nextExp.has(sym)) removedExports.push({ file: rel, symbol: sym });
    }

    const prevRoutes = new Set(prev.routes || []);
    const nextRoutes = new Set(f.routes || []);
    for (const r of nextRoutes) {
      if (!prevRoutes.has(r)) addedRoutes.push({ file: rel, route: r });
    }
    for (const r of prevRoutes) {
      if (!nextRoutes.has(r)) removedRoutes.push({ file: rel, route: r });
    }

    const prevDeps = new Set((prev.dependencies || []).map(normalizeRel));
    const nextDeps = new Set((f.dependencies || []).map(normalizeRel));
    for (const d of nextDeps) {
      if (!prevDeps.has(d)) addedEdges.push(`${rel} -> ${d}`);
    }
    for (const d of prevDeps) {
      if (!nextDeps.has(d)) removedEdges.push(`${rel} -> ${d}`);
    }
  }

  for (const [rel, prev] of beforeFiles.entries()) {
    if (!afterFiles.has(rel)) {
      removedFiles.push(rel);
      for (const sym of prev.exports || [])
        removedExports.push({ file: rel, symbol: sym });
      for (const r of prev.routes || [])
        removedRoutes.push({ file: rel, route: r });
    }
  }

  const summaryLines = [];
  if (addedFiles.length)
    summaryLines.push(`+ Files added: ${addedFiles.join(", ")}`);
  if (removedFiles.length)
    summaryLines.push(`- Files removed: ${removedFiles.join(", ")}`);
  for (const e of addedExports.slice(0, 8)) {
    summaryLines.push(`+ Public symbol exported: ${e.file} → ${e.symbol}`);
  }
  for (const e of removedExports.slice(0, 8)) {
    summaryLines.push(`- Public symbol removed: ${e.file} → ${e.symbol}`);
  }
  for (const r of addedRoutes.slice(0, 6)) {
    summaryLines.push(`+ Route added: ${r.file} → ${r.route}`);
  }
  for (const r of removedRoutes.slice(0, 6)) {
    summaryLines.push(`- Route removed: ${r.file} → ${r.route}`);
  }
  for (const edge of addedEdges.slice(0, 6)) {
    summaryLines.push(`+ Dependency edge: ${edge}`);
  }
  for (const edge of removedEdges.slice(0, 6)) {
    summaryLines.push(`- Dependency edge removed: ${edge}`);
  }

  return {
    addedFiles,
    removedFiles,
    addedExports,
    removedExports,
    addedRoutes,
    removedRoutes,
    addedEdges,
    removedEdges,
    summaryLines,
  };
}

module.exports = {
  CONTRACT_FILENAME,
  loadArchitectureContract,
  saveArchitectureContract,
  findDependencyCycles,
  evaluateArchitectureDrift,
  computeImpactRadius,
  computeSemanticDiff,
};
