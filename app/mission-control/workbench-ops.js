// ARKHIM P0 Workbench Operations:
// - Fast 0-token workspace file index (for Ctrl+P Command Palette)
// - Global Search & Replace (Ctrl+Shift+F) with secret & path-traversal protection
// - Interactive Agent Diff Review Store (Accept / Reject per file or all)
const fs = require("node:fs");
const path = require("node:path");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".arkhim",
  ".next",
  "target",
  "__pycache__",
]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".exe",
  ".dll",
  ".zip",
  ".gz",
  ".tar",
  ".pdf",
  ".woff",
  ".woff2",
  ".ttf",
  ".mp4",
  ".mp3",
  ".wav",
  ".asar",
  ".node",
]);

function isBlockedSecretPath(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/");
  const base = path.basename(norm).toLowerCase();
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.endsWith(".pfx") ||
    base === "preferences.json"
  );
}

function listWorkspaceFiles(workspaceRoot, maxFiles = 1500) {
  const root = path.resolve(workspaceRoot || process.cwd());
  const files = [];

  function walk(dir) {
    if (files.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(path.join(dir, ent.name));
      } else if (ent.isFile()) {
        const full = path.join(dir, ent.name);
        const rel = path.relative(root, full).replace(/\\/g, "/");
        if (isBlockedSecretPath(rel)) continue;
        files.push(rel);
      }
    }
  }

  walk(root);
  files.sort();
  return files;
}

function globalSearchReplace(
  workspaceRoot,
  {
    query = "",
    caseSensitive = false,
    replaceWith = null,
    maxMatches = 200,
  } = {},
) {
  const q = String(query || "");
  if (!q) return { ok: false, error: "EMPTY_QUERY", matches: [] };

  const root = path.resolve(workspaceRoot || process.cwd());
  const files = listWorkspaceFiles(root, 1500);
  const needle = caseSensitive ? q : q.toLowerCase();
  const matches = [];
  let filesChanged = 0;
  let totalReplaced = 0;

  for (const rel of files) {
    if (matches.length >= maxMatches && replaceWith == null) break;
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXTS.has(ext)) continue;

    const full = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(full);
      if (stat.size > 1024 * 1024) continue; // skip >1MB files
    } catch {
      continue;
    }

    let content;
    try {
      content = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    let fileHasMatch = false;
    for (let i = 0; i < lines.length; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      const idx = hay.indexOf(needle);
      if (idx >= 0) {
        fileHasMatch = true;
        if (matches.length < maxMatches) {
          matches.push({
            file: rel,
            line: i + 1,
            column: idx + 1,
            preview: lines[i].trim().slice(0, 140),
          });
        }
      }
    }

    if (fileHasMatch && typeof replaceWith === "string") {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(escaped, caseSensitive ? "g" : "gi");
      let count = 0;
      const updated = content.replace(re, () => {
        count += 1;
        return replaceWith;
      });
      if (count > 0 && updated !== content) {
        fs.writeFileSync(full, updated, "utf8");
        filesChanged += 1;
        totalReplaced += count;
      }
    }
  }

  return {
    ok: true,
    query: q,
    matches,
    truncated: matches.length >= maxMatches,
    filesChanged,
    totalReplaced,
  };
}

function buildUnifiedDiff(beforeText, afterText) {
  const a = beforeText == null ? [] : String(beforeText).split(/\r?\n/);
  const b = afterText == null ? [] : String(afterText).split(/\r?\n/);
  const lines = [];
  const maxLen = Math.max(a.length, b.length);
  let added = 0;
  let removed = 0;

  for (let i = 0; i < maxLen; i++) {
    const left = i < a.length ? a[i] : undefined;
    const right = i < b.length ? b[i] : undefined;
    if (left === right) {
      if (lines.length < 400) {
        lines.push({ type: "ctx", line: i + 1, text: left });
      }
    } else {
      if (left !== undefined) {
        removed += 1;
        if (lines.length < 400)
          lines.push({ type: "del", line: i + 1, text: left });
      }
      if (right !== undefined) {
        added += 1;
        if (lines.length < 400)
          lines.push({ type: "add", line: i + 1, text: right });
      }
    }
  }

  return { added, removed, lines };
}

class DiffReviewStore {
  constructor() {
    // relPath -> { file, existedBefore, beforeContent, afterContent, deleted, updatedAt }
    this.pending = new Map();
  }

  recordChange(relPath, beforeContent, afterContent, { deleted = false } = {}) {
    const file = String(relPath || "").replace(/\\/g, "/");
    if (!file) return;
    const prev = this.pending.get(file);
    const initialBefore = prev ? prev.beforeContent : beforeContent;
    const existedBefore = prev ? prev.existedBefore : beforeContent !== null;
    this.pending.set(file, {
      file,
      existedBefore,
      beforeContent: initialBefore,
      afterContent: deleted ? null : afterContent,
      deleted,
      updatedAt: Date.now(),
    });
  }

  list() {
    return Array.from(this.pending.values()).map((item) => {
      const diff = buildUnifiedDiff(item.beforeContent, item.afterContent);
      return {
        file: item.file,
        existedBefore: item.existedBefore,
        deleted: item.deleted,
        added: diff.added,
        removed: diff.removed,
        lines: diff.lines,
        updatedAt: item.updatedAt,
      };
    });
  }

  accept(file) {
    const key = String(file || "").replace(/\\/g, "/");
    if (!this.pending.has(key)) return { ok: false, error: "DIFF_NOT_FOUND" };
    this.pending.delete(key);
    return { ok: true, file: key, remaining: this.pending.size };
  }

  reject(workspaceRoot, file) {
    const key = String(file || "").replace(/\\/g, "/");
    const item = this.pending.get(key);
    if (!item) return { ok: false, error: "DIFF_NOT_FOUND" };

    const root = path.resolve(workspaceRoot);
    const full = path.resolve(root, key);
    if (!full.startsWith(root)) {
      return { ok: false, error: "PATH_OUTSIDE_WORKSPACE" };
    }

    if (item.existedBefore) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, item.beforeContent ?? "", "utf8");
    } else if (fs.existsSync(full)) {
      fs.unlinkSync(full);
    }

    this.pending.delete(key);
    return {
      ok: true,
      file: key,
      restored: item.existedBefore,
      remaining: this.pending.size,
    };
  }

  acceptAll() {
    const count = this.pending.size;
    this.pending.clear();
    return { ok: true, accepted: count, remaining: 0 };
  }

  rejectAll(workspaceRoot) {
    const keys = Array.from(this.pending.keys());
    for (const k of keys) {
      this.reject(workspaceRoot, k);
    }
    return { ok: true, rejected: keys.length, remaining: 0 };
  }

  clear() {
    this.pending.clear();
  }
}

module.exports = {
  listWorkspaceFiles,
  globalSearchReplace,
  buildUnifiedDiff,
  DiffReviewStore,
  isBlockedSecretPath,
};
