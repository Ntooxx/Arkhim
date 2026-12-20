// Arkhim Dive — Milestone P7: 0-Token Live Parameter, Uniform & Physics Source Patcher
// Discovers tunable parameters (window.__ARKHIM_PARAMS__, CONFIG objects, GLSL uniforms)
// and deterministically patches tuned values back into workspace source files at 0 LLM tokens.
const fs = require("node:fs");
const path = require("node:path");
const { normalizePath } = require("./classifier");
const { shouldIgnore, isSensitivePath } = require("./collector");

const SCAN_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".css",
  ".scss",
  ".glsl",
  ".frag",
  ".vert",
]);

function inferParamMeta(key, rawValue) {
  if (typeof rawValue === "boolean") {
    return { key, label: key, type: "boolean", value: rawValue };
  }
  if (typeof rawValue === "string" && /^#[0-9a-f]{3,8}$/i.test(rawValue)) {
    return { key, label: key, type: "color", value: rawValue };
  }
  const num = Number(rawValue);
  if (Number.isFinite(num)) {
    const abs = Math.abs(num);
    const isInt = Number.isInteger(num) && abs >= 2;
    const min = num < 0 ? num * 2 : 0;
    const max =
      abs === 0
        ? 10
        : abs < 1
          ? 2
          : abs <= 10
            ? Math.max(10, abs * 3)
            : Math.ceil(abs * 2.5);
    const step = isInt ? 1 : abs < 1 ? 0.01 : 0.1;
    return { key, label: key, type: "number", value: num, min, max, step };
  }
  return null;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function listScannableFiles(workspaceRoot, maxFiles = 200) {
  const root = path.resolve(workspaceRoot);
  const out = [];
  if (!fs.existsSync(root)) return out;
  const walk = (dir, depth) => {
    if (depth > 5 || out.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= maxFiles) break;
      const abs = path.join(dir, e.name);
      const rel = normalizePath(abs, root);
      if (shouldIgnore(rel) || isSensitivePath(rel)) continue;
      if (e.isDirectory()) {
        walk(abs, depth + 1);
      } else if (SCAN_EXTS.has(path.extname(e.name).toLowerCase())) {
        try {
          if (fs.statSync(abs).size <= 300 * 1024) out.push({ abs, rel });
        } catch {}
      }
    }
  };
  walk(root, 0);
  return out;
}

function parseObjectBlockEntries(blockText) {
  const found = [];
  // 1. Rich descriptor: key: { value: 0.45, min: 0, max: 2, step: 0.05, label: "Gravity" }
  const richRe =
    /([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*\{\s*([^}]*?\bvalue\s*:\s*([^,}\n]+)[^}]*)\}/g;
  let m;
  const seen = new Set();
  while ((m = richRe.exec(blockText)) !== null) {
    const key = m[1];
    const body = m[2];
    const rawVal = m[3].trim();
    let val;
    if (rawVal === "true") val = true;
    else if (rawVal === "false") val = false;
    else if (/^["']#[0-9a-f]{3,8}["']$/i.test(rawVal))
      val = rawVal.slice(1, -1);
    else if (/^-?\d+(?:\.\d+)?$/.test(rawVal)) val = Number(rawVal);
    else continue;

    const meta = inferParamMeta(key, val);
    if (!meta) continue;
    const minM = body.match(/\bmin\s*:\s*(-?\d+(?:\.\d+)?)/);
    const maxM = body.match(/\bmax\s*:\s*(-?\d+(?:\.\d+)?)/);
    const stepM = body.match(/\bstep\s*:\s*(-?\d+(?:\.\d+)?)/);
    const labelM = body.match(/\blabel\s*:\s*["']([^"']+)["']/);
    if (minM) meta.min = Number(minM[1]);
    if (maxM) meta.max = Number(maxM[1]);
    if (stepM) meta.step = Number(stepM[1]);
    if (labelM) meta.label = labelM[1];
    seen.add(key);
    found.push(meta);
  }

  // 2. Flat literal: key: 0.45 | key: "#00f0ff" | key: true
  const flatRe =
    /(?:^|[,{\n])\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*(-?\d+(?:\.\d+)?|true|false|["']#[0-9a-f]{3,8}["'])(?=\s*[,}\n])/gi;
  while ((m = flatRe.exec(blockText)) !== null) {
    const key = m[1];
    if (seen.has(key) || ["value", "min", "max", "step"].includes(key))
      continue;
    const rawVal = m[2].trim();
    const val =
      rawVal === "true"
        ? true
        : rawVal === "false"
          ? false
          : rawVal.startsWith('"') || rawVal.startsWith("'")
            ? rawVal.slice(1, -1)
            : Number(rawVal);
    const meta = inferParamMeta(key, val);
    if (meta) {
      seen.add(key);
      found.push(meta);
    }
  }
  return found;
}

function extractBalancedBlock(text, startBraceIdx) {
  let depth = 0;
  for (let i = startBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(startBraceIdx, i + 1);
    }
  }
  return "";
}

function scanTunableParams(workspaceRoot) {
  const files = listScannableFiles(workspaceRoot);
  const params = [];
  const seenKey = new Set();

  for (const { abs, rel } of files) {
    let text;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }

    // Match window.__ARKHIM_PARAMS__ = { ... } or const CONFIG = { ... } or window.CONFIG = { ... }
    const anchorRe =
      /(?:window\.__ARKHIM_PARAMS__|window\.CONFIG|\b(?:const|let|var)\s+(?:__ARKHIM_PARAMS__|CONFIG|PARAMS))\s*=\s*\{/g;
    let m;
    while ((m = anchorRe.exec(text)) !== null) {
      const braceIdx = m.index + m[0].length - 1;
      const block = extractBalancedBlock(text, braceIdx);
      if (!block) continue;
      for (const entry of parseObjectBlockEntries(block)) {
        if (seenKey.has(`${rel}:${entry.key}`)) continue;
        seenKey.add(`${rel}:${entry.key}`);
        params.push({ ...entry, file: rel, source: "object" });
      }
    }

    // Also detect GLSL uniform declarations with default initializer: uniform float uBloom = 1.2;
    const glslRe =
      /\buniform\s+(float|int)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*;/g;
    while ((m = glslRe.exec(text)) !== null) {
      const key = m[2];
      if (seenKey.has(`${rel}:${key}`)) continue;
      const meta = inferParamMeta(key, Number(m[3]));
      if (meta) {
        seenKey.add(`${rel}:${key}`);
        params.push({ ...meta, file: rel, source: "glsl-uniform" });
      }
    }

    // Zero-setup fallback: scan CSS custom properties (--accent: #...; --radius: 12px;)
    if (/\.(css|scss|html)$/i.test(rel)) {
      const cssRe =
        /(--[A-Za-z0-9_-]{2,})\s*:\s*(#[0-9a-f]{3,8}|-?\d+(?:\.\d+)?)(px|rem|em|%)?\s*;/gi;
      while ((m = cssRe.exec(text)) !== null) {
        const key = m[1];
        if (seenKey.has(`${rel}:${key}`)) continue;
        const unit = m[3] || "";
        const rawVal = m[2].startsWith("#") ? m[2] : Number(m[2]);
        const meta = inferParamMeta(key, rawVal);
        if (meta) {
          meta.unit = unit;
          meta.cssVar = true;
          seenKey.add(`${rel}:${key}`);
          params.push({ ...meta, file: rel, source: "css-var" });
        }
      }
    }
  }

  return params;
}

function formatLiteral(value, existingQuote = '"') {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string")
    return `${existingQuote}${value}${existingQuote}`;
  return JSON.stringify(value);
}

function patchKeyInText(text, key, newValue) {
  const ek = escapeRegExp(key);

  // 1. Rich object descriptor: key: { ... value: <old> ... }
  const richRe = new RegExp(
    `(\\b${ek}\\s*:\\s*\\{[^}]*?\\bvalue\\s*:\\s*)(-?\\d+(?:\\.\\d+)?|true|false|(["'])#[0-9a-fA-F]{3,8}\\3)`,
  );
  const richMatch = text.match(richRe);
  if (richMatch) {
    const quote = richMatch[3] || '"';
    const nextLit = formatLiteral(newValue, quote);
    return {
      changed: richMatch[2] !== nextLit,
      oldValue: richMatch[2],
      text: text.replace(richRe, `$1${nextLit}`),
    };
  }

  // 2. Flat object literal inside CONFIG / __ARKHIM_PARAMS__: key: <old>
  const flatRe = new RegExp(
    `((?:^|[,{\\n])\\s*${ek}\\s*:\\s*)(-?\\d+(?:\\.\\d+)?|true|false|(["'])#[0-9a-fA-F]{3,8}\\3)(?=\\s*[,}\\n])`,
  );
  const flatMatch = text.match(flatRe);
  if (flatMatch) {
    const quote = flatMatch[3] || '"';
    const nextLit = formatLiteral(newValue, quote);
    return {
      changed: flatMatch[2] !== nextLit,
      oldValue: flatMatch[2],
      text: text.replace(flatRe, `$1${nextLit}`),
    };
  }

  // 3. GLSL uniform initializer: uniform float key = <old>;
  const glslRe = new RegExp(
    `(\\buniform\\s+(?:float|int)\\s+${ek}\\s*=\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*;)`,
  );
  const glslMatch = text.match(glslRe);
  if (glslMatch && typeof newValue === "number") {
    const nextLit = String(newValue);
    return {
      changed: glslMatch[2] !== nextLit,
      oldValue: glslMatch[2],
      text: text.replace(glslRe, `$1${nextLit}$3`),
    };
  }

  // 4. CSS custom property: --var-name: <old><unit>;
  if (key.startsWith("--")) {
    const cssRe = new RegExp(
      `(${ek}\\s*:\\s*)(#[0-9a-fA-F]{3,8}|-?\\d+(?:\\.\\d+)?)(px|rem|em|%)?(\\s*;)`,
    );
    const cssMatch = text.match(cssRe);
    if (cssMatch) {
      const nextLit = `${newValue}${cssMatch[3] || ""}`;
      const oldFull = `${cssMatch[2]}${cssMatch[3] || ""}`;
      return {
        changed: oldFull !== nextLit,
        oldValue: oldFull,
        text: text.replace(cssRe, `$1${nextLit}$4`),
      };
    }
  }

  return { changed: false, oldValue: null, text };
}

function applyTunedParamsToSource(
  workspaceRoot,
  updates = [],
  { onBeforeWrite } = {},
) {
  const root = path.resolve(workspaceRoot);
  const scanned = scanTunableParams(root);
  const fileLookup = new Map();
  for (const p of scanned) {
    if (!fileLookup.has(p.key)) fileLookup.set(p.key, p.file);
  }

  const allFiles = listScannableFiles(root);
  const applied = [];
  const skipped = [];

  // Group updates by target file (or search all files containing __ARKHIM_PARAMS__/CONFIG)
  const fileTextCache = new Map();
  const dirtyFiles = new Set();

  const readCached = (rel) => {
    if (!fileTextCache.has(rel)) {
      const full = path.resolve(root, rel);
      fileTextCache.set(rel, fs.readFileSync(full, "utf8"));
    }
    return fileTextCache.get(rel);
  };

  for (const item of updates) {
    const key = String(item?.key || "").trim();
    if (!key) continue;
    const candidateFiles = [];
    if (item.file && !isSensitivePath(item.file))
      candidateFiles.push(item.file);
    if (fileLookup.has(key) && !candidateFiles.includes(fileLookup.get(key))) {
      candidateFiles.push(fileLookup.get(key));
    }
    if (!candidateFiles.length) {
      for (const f of allFiles) candidateFiles.push(f.rel);
    }

    let patched = false;
    for (const rel of candidateFiles) {
      const full = path.resolve(root, rel);
      if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) continue;
      let text;
      try {
        text = readCached(rel);
      } catch {
        continue;
      }
      if (!text.includes(key)) continue;
      const res = patchKeyInText(text, key, item.value);
      if (res.oldValue !== null) {
        if (res.changed) {
          fileTextCache.set(rel, res.text);
          dirtyFiles.add(rel);
        }
        applied.push({
          key,
          file: rel,
          oldValue: res.oldValue,
          newValue: item.value,
          changed: res.changed,
        });
        patched = true;
        break;
      }
    }
    if (!patched) skipped.push({ key, reason: "KEY_NOT_FOUND_IN_SOURCE" });
  }

  for (const rel of dirtyFiles) {
    const full = path.resolve(root, rel);
    onBeforeWrite?.(full, rel);
    fs.writeFileSync(full, fileTextCache.get(rel), "utf8");
  }

  return {
    ok: applied.length > 0,
    applied,
    skipped,
    modifiedFiles: Array.from(dirtyFiles),
  };
}

module.exports = {
  scanTunableParams,
  applyTunedParamsToSource,
  patchKeyInText,
  inferParamMeta,
};
