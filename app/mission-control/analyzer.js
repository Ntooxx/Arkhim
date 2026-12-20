// Arkhim Dive — 0-Token Static Repository & Dependency Graph Analyzer
// Deterministically scans any workspace in milliseconds (zero LLM tokens),
// discovers Macro Cores -> Sub-Cores, resolves real import/require edges,
// extracts exported symbols/routes, and builds plain-English module summaries.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { classifyZone, normalizePath } = require("./classifier");
const { shouldIgnore, isSensitivePath } = require("./collector");

const ANALYZABLE_EXTS = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".css",
  ".scss",
  ".vue",
  ".svelte",
  ".py",
  ".go",
  ".rs",
  ".ps1",
  ".json",
]);

const RESOLVE_SUFFIXES = [
  "",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".cjs",
  ".mjs",
  "/index.js",
  "/index.ts",
  "/index.tsx",
];

function titleCase(str) {
  return String(str || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function mapMacroCore(zone) {
  if (["frontend", "backend", "mcp", "tests"].includes(zone)) return zone;
  return "backend";
}

function inferSubCoreName(relPath, core) {
  const norm = relPath.replace(/\\/g, "/");
  const parts = norm.split("/");
  const base = path.posix.basename(norm).toLowerCase();

  // Folder-based semantic sub-cores first (scales cleanly to large repos)
  if (
    parts.length >= 3 &&
    ["app", "src", "packages", "lib", "services"].includes(parts[0])
  ) {
    return titleCase(parts[1]);
  }
  if (parts.length >= 2 && !["app", "src"].includes(parts[0])) {
    const top = parts[0].toLowerCase();
    if (top === "test" || top === "tests" || top === "__tests__") {
      if (
        base.includes("mcp") ||
        base.includes("policy") ||
        base.includes("guard")
      )
        return "Security & MCP Tests";
      if (
        base.includes("mission") ||
        base.includes("hud") ||
        base.includes("bar")
      )
        return "UI & Mission Tests";
      if (
        base.includes("uia") ||
        base.includes("windows") ||
        base.includes("control")
      )
        return "OS Driver Tests";
      return "Core Unit Tests";
    }
    return titleCase(parts[0]);
  }

  // Flat folder semantic clustering for root/app/src files
  if (core === "frontend") {
    if (/(hud|overlay|label)/.test(base)) return "Overlay & HUD";
    if (/(bar|setup|style|review)/.test(base)) return "Command Bar UI";
    return "Web UI";
  }
  if (core === "mcp") {
    if (/(policy|guard|stagnation)/.test(base)) return "Policy & Safety";
    return "MCP Protocol";
  }
  if (core === "tests") return "Test Suites";

  // Backend flat-file clustering
  if (
    /(openrouter|gemini|codex|vercel|realtime|minicpm|gateway|provider|chat-|local-vision)/.test(
      base,
    )
  ) {
    return "LLM Providers & Gateways";
  }
  if (/(audio|speech|voice|phrases|languages|i18n)/.test(base)) {
    return "Voice & Localization";
  }
  if (
    /(native|linux|keyboard|pointing|input-guard|shortcuts|visibility)/.test(
      base,
    )
  ) {
    return "OS Input & Drivers";
  }
  if (/(main|conversation|updates|local-services|commands)/.test(base)) {
    return "Core Runtime";
  }
  if (base === "package.json" || base.endsWith(".json")) {
    return "Project Config";
  }
  return "Core Modules";
}

function extractLeadingComment(text) {
  const lines = text.split(/\r?\n/).slice(0, 10);
  const collected = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#!")) continue;
    if (line.startsWith("//")) {
      collected.push(line.replace(/^\/\/\s*/, ""));
    } else if (line.startsWith("#") && !line.startsWith("#include")) {
      collected.push(line.replace(/^#\s*/, ""));
    } else if (line.startsWith("/*")) {
      const cleaned = line
        .replace(/^\/\*+\s*/, "")
        .replace(/\*+\/$/, "")
        .trim();
      if (cleaned) collected.push(cleaned);
    } else {
      break;
    }
    if (collected.length >= 2) break;
  }
  return collected.join(" ").trim().slice(0, 150);
}

function extractImports(text, ext = "") {
  const specs = new Set();
  // JS / TS relative imports & requires
  const jsPatterns = [
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g,
    /\bexport\s+[^"']*?\s+from\s+["']([^"']+)["']/g,
  ];
  for (const re of jsPatterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[1] && (m[1].startsWith(".") || m[1].startsWith("/"))) {
        specs.add(m[1]);
      }
    }
  }

  // Rust: mod foo; | use crate::foo::...; | use super::foo;
  if (ext === ".rs") {
    let m;
    const modRe = /^\s*(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/gm;
    while ((m = modRe.exec(text)) !== null) specs.add(`rs:mod:${m[1]}`);
    const crateRe =
      /\buse\s+(?:crate|super)::([A-Za-z_][A-Za-z0-9_]*)(?:::[A-Za-z_][A-Za-z0-9_]*)?/g;
    while ((m = crateRe.exec(text)) !== null) specs.add(`rs:crate:${m[1]}`);
  }

  // Python: from .foo import bar | from pkg.foo import bar | import foo
  if (ext === ".py") {
    let m;
    const pyFromRe = /^\s*from\s+(\.{0,2}[A-Za-z0-9_.]+)\s+import\b/gm;
    while ((m = pyFromRe.exec(text)) !== null) specs.add(`py:${m[1]}`);
    const pyImpRe = /^\s*import\s+([A-Za-z_][A-Za-z0-9_.]*)/gm;
    while ((m = pyImpRe.exec(text)) !== null) specs.add(`py:${m[1]}`);
  }

  return Array.from(specs);
}

function extractExports(text) {
  const syms = new Set();
  // module.exports = { A, B }
  const cjsObj = text.match(/module\.exports\s*=\s*\{([\s\S]{1,400}?)\}/);
  if (cjsObj) {
    for (const token of cjsObj[1].split(",")) {
      const name = token.split(":")[0].trim();
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) syms.add(name);
    }
  }
  // module.exports = Foo
  const cjsSingle = text.match(
    /module\.exports\s*=\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*;/,
  );
  if (cjsSingle) syms.add(cjsSingle[1]);

  // export function / class / const / async function
  const esmRe =
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let m;
  while ((m = esmRe.exec(text)) !== null) syms.add(m[1]);

  // Python def / class, Go func, Rust pub fn / struct / enum
  const pyRe = /^\s*(?:def|class|func)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
  while ((m = pyRe.exec(text)) !== null) syms.add(m[1]);

  const rsRe =
    /^\s*pub(?:\(crate\))?\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
  while ((m = rsRe.exec(text)) !== null) syms.add(m[1]);

  return Array.from(syms).slice(0, 12);
}

function extractRoutes(text) {
  const routes = new Set();
  const httpRe =
    /(?:url\.pathname\s*===|app\.(?:get|post|put|delete|patch)|router\.(?:get|post|put|delete))\s*\(?["'](\/[A-Za-z0-9_/:.-]*)["']/g;
  let m;
  while ((m = httpRe.exec(text)) !== null) routes.add(m[1]);

  const mcpRe = /\b((?:opensky|arkhim)_[a-z0-9_]+)\b/g;
  while ((m = mcpRe.exec(text)) !== null) routes.add(`mcp:${m[1]}`);

  return Array.from(routes).slice(0, 8);
}

function resolveImportPath(fromRel, spec, allFileSet) {
  const baseDir = path.posix.dirname(fromRel);

  // Rust module resolution
  if (spec.startsWith("rs:mod:") || spec.startsWith("rs:crate:")) {
    const modName = spec.split(":").pop();
    const candidates = [
      path.posix.join(baseDir, `${modName}.rs`),
      path.posix.join(baseDir, modName, "mod.rs"),
      `src/${modName}.rs`,
      `src/${modName}/mod.rs`,
    ];
    for (const c of candidates) {
      const norm = path.posix.normalize(c);
      if (allFileSet.has(norm)) return norm;
    }
    return null;
  }

  // Python module resolution
  if (spec.startsWith("py:")) {
    const modSpec = spec.slice(3);
    const cleaned = modSpec.replace(/^\.+/, "").replace(/\./g, "/");
    const candidates = [
      path.posix.join(baseDir, `${cleaned}.py`),
      path.posix.join(baseDir, cleaned, "__init__.py"),
      `${cleaned}.py`,
      `src/${cleaned}.py`,
    ];
    for (const c of candidates) {
      const norm = path.posix.normalize(c);
      if (allFileSet.has(norm)) return norm;
    }
    return null;
  }

  const joined = path.posix.normalize(
    spec.startsWith("/") ? spec.slice(1) : path.posix.join(baseDir, spec),
  );
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = joined + suffix;
    if (allFileSet.has(candidate)) return candidate;
  }
  return null;
}

function buildDeterministicSummary(subCore) {
  const comments = subCore.files
    .map((f) => f.docComment)
    .filter((c) => c && c.length > 14);
  if (comments.length > 0) {
    return comments[0];
  }
  const bits = [];
  if (subCore.routes.length) {
    bits.push(`Exposes ${subCore.routes.slice(0, 3).join(", ")}`);
  }
  if (subCore.exports.length) {
    bits.push(`Provides ${subCore.exports.slice(0, 4).join(", ")}`);
  }
  if (bits.length) return bits.join(" · ");
  return `${subCore.name} module containing ${subCore.files.length} workspace file(s).`;
}

function analyzeWorkspace(workspaceRoot, { maxFiles = 400 } = {}) {
  const t0 = performance.now();
  const root = path.resolve(workspaceRoot || process.cwd());
  const files = [];

  if (fs.existsSync(root)) {
    const walk = (dir, depth) => {
      if (depth > 6 || files.length >= maxFiles) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (files.length >= maxFiles) break;
        const abs = path.join(dir, e.name);
        const rel = normalizePath(abs, root);
        if (shouldIgnore(rel) || isSensitivePath(rel)) continue;
        if (e.isDirectory()) {
          walk(abs, depth + 1);
        } else {
          const ext = path.extname(e.name).toLowerCase();
          if (!ANALYZABLE_EXTS.has(ext)) continue;
          try {
            const stat = fs.statSync(abs);
            if (stat.size > 384 * 1024) continue;
            const text = fs.readFileSync(abs, "utf8");
            const zone = classifyZone({ file: rel });
            const core = mapMacroCore(zone);
            const subCoreName = inferSubCoreName(rel, core);
            files.push({
              file: rel,
              name: path.posix.basename(rel),
              core,
              subCoreName,
              subCoreId: `${core}:${subCoreName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
              loc: text.split(/\r?\n/).length,
              size: stat.size,
              mtimeMs: Math.round(stat.mtimeMs),
              docComment: extractLeadingComment(text),
              rawImports: extractImports(text, ext),
              exports: extractExports(text),
              routes: extractRoutes(text),
            });
          } catch {}
        }
      }
    };
    walk(root, 0);
  }

  const fileSet = new Set(files.map((f) => f.file));
  const fileByPath = new Map(files.map((f) => [f.file, f]));

  // Resolve real file-to-file imports
  for (const f of files) {
    f.dependencies = [];
    for (const spec of f.rawImports) {
      const target = resolveImportPath(f.file, spec, fileSet);
      if (target && target !== f.file) f.dependencies.push(target);
    }
    delete f.rawImports;
  }

  // Group into Macro Cores -> Sub-Cores
  const cores = {
    frontend: { id: "frontend", label: "Frontend", subCores: new Map() },
    backend: { id: "backend", label: "Backend", subCores: new Map() },
    mcp: { id: "mcp", label: "MCP / TOOLS", subCores: new Map() },
    tests: { id: "tests", label: "Tests", subCores: new Map() },
  };
  const subCoreById = new Map();

  for (const f of files) {
    const coreObj = cores[f.core];
    if (!coreObj.subCores.has(f.subCoreId)) {
      const sc = {
        id: f.subCoreId,
        core: f.core,
        name: f.subCoreName,
        files: [],
        loc: 0,
        exports: new Set(),
        routes: new Set(),
        outgoing: new Map(), // targetSubCoreId -> weight
        incoming: new Map(), // sourceSubCoreId -> weight
      };
      coreObj.subCores.set(f.subCoreId, sc);
      subCoreById.set(f.subCoreId, sc);
    }
    const sc = coreObj.subCores.get(f.subCoreId);
    sc.files.push(f);
    sc.loc += f.loc;
    f.exports.forEach((x) => sc.exports.add(x));
    f.routes.forEach((r) => sc.routes.add(r));
  }

  // Aggregate directed dependency edges across Sub-Cores
  const edgeMap = new Map();
  for (const f of files) {
    const fromSc = subCoreById.get(f.subCoreId);
    for (const depPath of f.dependencies) {
      const depFile = fileByPath.get(depPath);
      if (!depFile || depFile.subCoreId === f.subCoreId) continue;
      const toSc = subCoreById.get(depFile.subCoreId);
      if (!fromSc || !toSc) continue;
      fromSc.outgoing.set(toSc.id, (fromSc.outgoing.get(toSc.id) || 0) + 1);
      toSc.incoming.set(fromSc.id, (toSc.incoming.get(fromSc.id) || 0) + 1);
      const key = `${fromSc.id}->${toSc.id}`;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, {
          from: fromSc.id,
          to: toSc.id,
          fromCore: fromSc.core,
          toCore: toSc.core,
          weight: 0,
        });
      }
      edgeMap.get(key).weight += 1;
    }
  }

  // Serialize clean JSON architecture snapshot
  const serializedCores = {};
  for (const [k, c] of Object.entries(cores)) {
    const list = Array.from(c.subCores.values())
      .map((sc) => {
        const exportsArr = Array.from(sc.exports).slice(0, 14);
        const routesArr = Array.from(sc.routes).slice(0, 8);
        const hashInput = sc.files
          .map((f) => `${f.file}:${f.size}:${f.mtimeMs}`)
          .sort()
          .join("|");
        const contentHash = crypto
          .createHash("sha256")
          .update(hashInput)
          .digest("hex")
          .slice(0, 12);
        const obj = {
          id: sc.id,
          core: sc.core,
          name: sc.name,
          fileCount: sc.files.length,
          loc: sc.loc,
          contentHash,
          exports: exportsArr,
          routes: routesArr,
          files: sc.files.map((f) => ({
            file: f.file,
            name: f.name,
            loc: f.loc,
            exports: f.exports,
            routes: f.routes,
            dependencies: f.dependencies,
            docComment: f.docComment,
          })),
          outgoing: Array.from(sc.outgoing.entries()).map(([id, weight]) => ({
            id,
            name: subCoreById.get(id)?.name || id,
            core: subCoreById.get(id)?.core || "",
            weight,
          })),
          incoming: Array.from(sc.incoming.entries()).map(([id, weight]) => ({
            id,
            name: subCoreById.get(id)?.name || id,
            core: subCoreById.get(id)?.core || "",
            weight,
          })),
        };
        obj.summary = buildDeterministicSummary(obj);
        return obj;
      })
      .sort((a, b) => b.fileCount - a.fileCount || b.loc - a.loc);

    serializedCores[k] = {
      id: c.id,
      label: c.label,
      fileCount: list.reduce((acc, s) => acc + s.fileCount, 0),
      loc: list.reduce((acc, s) => acc + s.loc, 0),
      subCores: list,
    };
  }

  return {
    workspaceRoot: root,
    totalFiles: files.length,
    totalLoc: files.reduce((acc, f) => acc + f.loc, 0),
    analyzeMs: Math.round((performance.now() - t0) * 10) / 10,
    cores: serializedCores,
    edges: Array.from(edgeMap.values()),
  };
}

function extractFileSymbols(content, relFile, ext) {
  const symbols = [];
  const lines = content.split(/\r?\n/);
  const isPy = ext === ".py";
  const isRust = ext === ".rs";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#"))
      continue;

    let m;
    if (isPy) {
      if (
        (m = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/))
      ) {
        symbols.push({
          symbol: m[1],
          kind: "def",
          file: relFile,
          line: i + 1,
          signature: trimmed.slice(0, 120),
        });
      } else if ((m = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/))) {
        symbols.push({
          symbol: m[1],
          kind: "class",
          file: relFile,
          line: i + 1,
          signature: trimmed.slice(0, 120),
        });
      }
      continue;
    }

    if (isRust) {
      if (
        (m = trimmed.match(
          /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
        ))
      ) {
        symbols.push({
          symbol: m[1],
          kind: "fn",
          file: relFile,
          line: i + 1,
          signature: trimmed.slice(0, 120),
        });
      } else if (
        (m = trimmed.match(
          /^(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|impl)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
        ))
      ) {
        symbols.push({
          symbol: m[2],
          kind: m[1],
          file: relFile,
          line: i + 1,
          signature: trimmed.slice(0, 120),
        });
      }
      continue;
    }

    // JS / TS / JSX / TSX
    if (
      (m = trimmed.match(
        /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/,
      ))
    ) {
      symbols.push({
        symbol: m[1],
        kind: "function",
        file: relFile,
        line: i + 1,
        signature: trimmed.slice(0, 120),
      });
    } else if (
      (m = trimmed.match(
        /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/,
      ))
    ) {
      symbols.push({
        symbol: m[2],
        kind: m[1],
        file: relFile,
        line: i + 1,
        signature: trimmed.slice(0, 120),
      });
    } else if (
      (m = trimmed.match(
        /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/,
      ))
    ) {
      symbols.push({
        symbol: m[1],
        kind: "function",
        file: relFile,
        line: i + 1,
        signature: trimmed.slice(0, 120),
      });
    } else if (
      /^\s{2,4}(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{/.test(
        line,
      )
    ) {
      const mm = line.match(
        /^\s{2,4}(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/,
      );
      const name = mm?.[1];
      if (
        name &&
        ![
          "if",
          "for",
          "while",
          "switch",
          "catch",
          "constructor",
          "return",
        ].includes(name)
      ) {
        symbols.push({
          symbol: name,
          kind: "method",
          file: relFile,
          line: i + 1,
          signature: trimmed.slice(0, 120),
        });
      }
    }
  }
  return symbols;
}

function indexWorkspaceSymbols(workspaceRoot, maxFiles = 500) {
  const root = path.resolve(workspaceRoot || process.cwd());
  const symbols = [];
  if (!fs.existsSync(root)) return symbols;

  let visited = 0;
  const walk = (dir, depth) => {
    if (depth > 6 || visited >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (visited >= maxFiles) break;
      const abs = path.join(dir, e.name);
      const rel = normalizePath(abs, root);
      if (shouldIgnore(rel) || isSensitivePath(rel)) continue;
      if (e.isDirectory()) {
        walk(abs, depth + 1);
      } else {
        const ext = path.extname(e.name).toLowerCase();
        if (!ANALYZABLE_EXTS.has(ext)) continue;
        visited++;
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 384 * 1024) continue;
          const text = fs.readFileSync(abs, "utf8");
          symbols.push(...extractFileSymbols(text, rel, ext));
        } catch {}
      }
    }
  };
  walk(root, 0);
  return symbols;
}

function lookupSymbol(workspaceRoot, query, limit = 20) {
  const needle = String(query || "")
    .trim()
    .toLowerCase();
  if (!needle) return [];
  const all = indexWorkspaceSymbols(workspaceRoot);
  const exact = [];
  const partial = [];
  for (const s of all) {
    const low = s.symbol.toLowerCase();
    if (low === needle) exact.push(s);
    else if (low.includes(needle)) partial.push(s);
  }
  return [...exact, ...partial].slice(0, limit);
}

function findSymbolReferences(workspaceRoot, symbol, limit = 30) {
  const name = String(symbol || "").trim();
  if (!name || !/^[A-Za-z0-9_$.-]+$/.test(name)) return [];
  const root = path.resolve(workspaceRoot || process.cwd());
  if (!fs.existsSync(root)) return [];

  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordRe = new RegExp(`\\b${escaped}\\b`);
  const defRe = new RegExp(
    `\\b(?:function|class|interface|type|enum|def|fn|struct|trait|const|let|var)\\s+${escaped}\\b|^\\s*(?:async\\s+)?${escaped}\\s*\\([^)]*\\)\\s*\\{`,
  );

  const refs = [];
  let visited = 0;
  const walk = (dir, depth) => {
    if (depth > 6 || visited >= 500 || refs.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (visited >= 500 || refs.length >= limit) break;
      const abs = path.join(dir, e.name);
      const rel = normalizePath(abs, root);
      if (shouldIgnore(rel) || isSensitivePath(rel)) continue;
      if (e.isDirectory()) {
        walk(abs, depth + 1);
      } else {
        const ext = path.extname(e.name).toLowerCase();
        if (!ANALYZABLE_EXTS.has(ext)) continue;
        visited++;
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 384 * 1024) continue;
          const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (!wordRe.test(lines[i])) continue;
            refs.push({
              file: rel,
              line: i + 1,
              isDefinition: defRe.test(lines[i]),
              snippet: lines[i].trim().slice(0, 140),
            });
            if (refs.length >= limit) break;
          }
        } catch {}
      }
    }
  };
  walk(root, 0);
  return refs;
}

module.exports = {
  analyzeWorkspace,
  extractImports,
  extractExports,
  extractRoutes,
  inferSubCoreName,
  indexWorkspaceSymbols,
  lookupSymbol,
  findSymbolReferences,
};
