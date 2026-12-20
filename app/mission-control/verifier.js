// ARKHIM Milestone P6 — 0-Token Deterministic Post-Edit Syntax Verifier
// Verifies JS/MJS/CJS, JSON, HTML inline <script> blocks, and CSS brace balance
// immediately after write_file / edit_file / replace_lines so smaller local models
// catch and auto-repair broken edits before reloading the Live Visual Viewport.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");

function runNodeCheck(filePath, timeout = 3500) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--check", filePath],
      {
        timeout,
        maxBuffer: 256 * 1024,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      },
      (err, _stdout, stderr) => {
        if (!err) return resolve({ ok: true });
        const raw = String(stderr || err.message || "").trim();
        const lineMatch = raw.match(/:(\d+)(?:\n|\r|$)/);
        const line = lineMatch ? Number(lineMatch[1]) : null;
        const msgLines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const summary =
          msgLines.find((l) => /SyntaxError|Error:/i.test(l)) ||
          msgLines[msgLines.length - 1] ||
          "JavaScript syntax error";
        resolve({
          ok: false,
          engine: "node --check",
          line,
          message: summary.slice(0, 260),
          raw: raw.slice(0, 600),
        });
      },
    );
  });
}

function verifyJsonContent(content) {
  try {
    JSON.parse(content);
    return { ok: true, engine: "JSON.parse" };
  } catch (err) {
    const msg = String(err?.message || "Invalid JSON");
    const posMatch = msg.match(/position\s+(\d+)/i);
    let line = null;
    if (posMatch) {
      const idx = Number(posMatch[1]);
      line = content.slice(0, idx).split(/\r?\n/).length;
    } else {
      const lnMatch = msg.match(/line\s+(\d+)/i);
      if (lnMatch) line = Number(lnMatch[1]);
    }
    return {
      ok: false,
      engine: "JSON.parse",
      line,
      message: msg.slice(0, 260),
    };
  }
}

function verifyCssContent(content) {
  // Strip /* ... */ comments and string literals before checking brace balance
  let inComment = false;
  let quote = null;
  let depth = 0;
  let line = 1;
  let lastOpenLine = 1;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === "\n") {
      line++;
      continue;
    }
    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) lastOpenLine = line;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth < 0) {
        return {
          ok: false,
          engine: "css-braces",
          line,
          message: `Unexpected closing brace '}' on line ${line}.`,
        };
      }
    }
  }
  if (depth > 0) {
    return {
      ok: false,
      engine: "css-braces",
      line: lastOpenLine,
      message: `Unclosed CSS block '{' opened on line ${lastOpenLine} (${depth} unclosed).`,
    };
  }
  return { ok: true, engine: "css-braces" };
}

async function verifyHtmlContent(content) {
  // Check for unclosed <script> tags and validate inline JS inside <script>...</script>
  const openCount = (content.match(/<script\b[^>]*>/gi) || []).length;
  const closeCount = (content.match(/<\/script>/gi) || []).length;
  if (openCount !== closeCount) {
    return {
      ok: false,
      engine: "html-script",
      line: null,
      message: `Mismatched <script> tags (${openCount} opening vs ${closeCount} closing).`,
    };
  }

  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(content)) !== null) {
    const attrs = m[1] || "";
    const code = m[2] || "";
    if (/\bsrc\s*=/i.test(attrs) || !code.trim()) continue;
    if (
      /\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|text\/plain|x-shader)/i.test(
        attrs,
      )
    ) {
      continue;
    }
    const isModule = /\btype\s*=\s*["']?module["']?/i.test(attrs);
    const startLine = content.slice(0, m.index).split(/\r?\n/).length;
    const ext = isModule ? ".mjs" : ".js";
    const tmpFile = path.join(
      os.tmpdir(),
      `arkhim-verify-${crypto.randomBytes(6).toString("hex")}${ext}`,
    );
    try {
      fs.writeFileSync(tmpFile, code, "utf8");
      const check = await runNodeCheck(tmpFile);
      if (!check.ok) {
        const htmlLine = check.line ? startLine + check.line - 1 : startLine;
        return {
          ok: false,
          engine: "html-inline-js",
          line: htmlLine,
          message: `Inline <script> syntax error near line ${htmlLine}: ${check.message}`,
        };
      }
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
    }
  }
  return { ok: true, engine: "html-inline-js" };
}

function runExternalCheck(bin, args, cwd, engine, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { cwd, timeout, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        if (!err) return resolve({ ok: true, engine });
        // If the compiler binary itself isn't installed on this machine, skip gracefully
        if (err.code === "ENOENT") {
          return resolve({
            ok: true,
            skipped: true,
            engine: `${engine} (not installed)`,
          });
        }
        const raw = String(stderr || stdout || err.message || "").trim();
        const lineMatch =
          raw.match(/line\s+(\d+)/i) ||
          raw.match(/\((\d+),\d+\)/) ||
          raw.match(/:(\d+):/);
        const line = lineMatch ? Number(lineMatch[1]) : null;
        const summary =
          raw
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .find((l) => /error|SyntaxError|TS\d+/i.test(l)) ||
          raw.slice(0, 240) ||
          `${engine} check failed`;
        resolve({
          ok: false,
          engine,
          line,
          message: summary.slice(0, 260),
        });
      },
    );
  });
}

function findNearestManifest(startDir, fileName) {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(cur, fileName))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

async function verifyPythonFile(fullPath) {
  const bin = process.platform === "win32" ? "python" : "python3";
  const res = await runExternalCheck(
    bin,
    ["-m", "py_compile", fullPath],
    path.dirname(fullPath),
    "py_compile",
    5000,
  );
  if (res.skipped && process.platform === "win32") {
    return await runExternalCheck(
      "py",
      ["-m", "py_compile", fullPath],
      path.dirname(fullPath),
      "py_compile",
      5000,
    );
  }
  return res;
}

async function verifyTypeScriptFile(fullPath) {
  const content = fs.readFileSync(fullPath, "utf8");
  const braceCheck = verifyCssContent(content);
  if (!braceCheck.ok) {
    return {
      ok: false,
      engine: "ts-braces",
      line: braceCheck.line,
      message: braceCheck.message.replace("CSS block", "TypeScript block"),
    };
  }
  const projectDir = findNearestManifest(
    path.dirname(fullPath),
    "tsconfig.json",
  );
  if (!projectDir) return { ok: true, engine: "ts-braces" };
  const localTsc = path.join(
    projectDir,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsc.cmd" : "tsc",
  );
  if (!fs.existsSync(localTsc)) return { ok: true, engine: "ts-braces" };
  return await runExternalCheck(
    localTsc,
    ["--noEmit", "--pretty", "false"],
    projectDir,
    "tsc --noEmit",
    12000,
  );
}

async function verifyRustFile(fullPath) {
  const crateDir = findNearestManifest(path.dirname(fullPath), "Cargo.toml");
  if (!crateDir) {
    const content = fs.readFileSync(fullPath, "utf8");
    const braceCheck = verifyCssContent(content);
    return braceCheck.ok
      ? { ok: true, engine: "rust-braces" }
      : {
          ok: false,
          engine: "rust-braces",
          line: braceCheck.line,
          message: braceCheck.message.replace("CSS block", "Rust block"),
        };
  }
  return await runExternalCheck(
    "cargo",
    ["check", "--message-format=short"],
    crateDir,
    "cargo check",
    15000,
  );
}

async function verifyFile(fullPath, relPath = "") {
  const t0 = performance.now();
  const ext = path.extname(fullPath || relPath).toLowerCase();
  if (!fs.existsSync(fullPath)) {
    return { ok: true, skipped: true, reason: "MISSING", durationMs: 0 };
  }

  let result = { ok: true, skipped: true, engine: "none" };
  try {
    if (ext === ".js" || ext === ".cjs" || ext === ".mjs") {
      result = await runNodeCheck(fullPath);
      if (result.ok) result.engine = "node --check";
    } else if (ext === ".json") {
      const content = fs.readFileSync(fullPath, "utf8");
      result = verifyJsonContent(content);
    } else if (ext === ".css") {
      const content = fs.readFileSync(fullPath, "utf8");
      result = verifyCssContent(content);
    } else if (ext === ".html" || ext === ".htm") {
      const content = fs.readFileSync(fullPath, "utf8");
      result = await verifyHtmlContent(content);
    } else if (ext === ".py") {
      result = await verifyPythonFile(fullPath);
    } else if (ext === ".ts" || ext === ".tsx") {
      result = await verifyTypeScriptFile(fullPath);
    } else if (ext === ".rs") {
      result = await verifyRustFile(fullPath);
    }
  } catch (err) {
    result = {
      ok: false,
      engine: "verifier",
      line: null,
      message: err?.message || "Verification error",
    };
  }

  return {
    ...result,
    file: relPath || path.basename(fullPath),
    durationMs: Math.round((performance.now() - t0) * 10) / 10,
  };
}

module.exports = {
  verifyFile,
  verifyJsonContent,
  verifyCssContent,
  verifyHtmlContent,
  verifyPythonFile,
  verifyTypeScriptFile,
  verifyRustFile,
};
